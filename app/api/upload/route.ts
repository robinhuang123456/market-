import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { currentUser } from "@/lib/auth";
import { saveUpload } from "@/lib/uploads";
import { visionDescribe, omniSense, llmReady } from "@/lib/agent";

// 文件上传：POST multipart/form-data { file }
// 返回 {kind, name, url, extracted}：
//  · 文档 → extracted = 文档全文
//  · 图片 → extracted = 视觉模型看图写出的卖点（未配 Key 时为空，前端诚实兜底）
//  · 语音 → extracted = 转写文本（前端当作主人说的话走正常对话流）
//  · 视频 → extracted = 大模型看视频写出的卖点（看不了就诚实说）
export async function POST(request: Request) {
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  let file: File | null = null;
  try {
    const form = await request.formData();
    file = form.get("file") as File | null;
  } catch {
    return NextResponse.json({ error: "请求体不是合法的 multipart 表单" }, { status: 400 });
  }
  if (!file) return NextResponse.json({ error: "没收到文件" }, { status: 400 });

  const saved = await saveUpload(user.id, file);
  if ("error" in saved) return NextResponse.json(saved, { status: 400 });

  let extracted = saved.extracted;
  const dataUrl = `data:${file.type || "application/octet-stream"};base64,${fs.readFileSync(path.join(process.cwd(), "public", saved.url.replace("/uploads/", "uploads/"))).toString("base64")}`;
  try {
    if (saved.kind === "image") {
      const seen = await visionDescribe(saved.url); // 眼睛：配了视觉模型就看，没配就 null
      if (seen) extracted = seen;
    } else if (saved.kind === "audio") {
      if (!llmReady()) {
        extracted = "";
        return NextResponse.json({ ...saved, extracted, note: "耳朵没配模型 Key：语音收到了但转写不了——到设置页配 Key，或直接打字给我。" });
      }
      extracted = await omniSense("audio", dataUrl, file.type || "audio/webm", "逐字转写这段语音的内容，只输出转写文本，不要任何解释。听不清的地方用〔听不清〕标注。");
    } else if (saved.kind === "video") {
      if (!llmReady()) {
        extracted = "";
        return NextResponse.json({ ...saved, extracted, note: "视频收到了，会挂在商品卡上。我没配视觉模型 Key，看不了内容——卖点你帮我说一句，或到设置页配 Key。" });
      }
      extracted = await omniSense("video", dataUrl, file.type || "video/mp4", "这是一个出售商品的展示视频。写出：商品是什么（认不出品牌就直说）+ 成色/状态 + 可见细节与亮点，100 字内，老实说，看不出来的不要编。");
    }
  } catch (e) {
    // 感知失败不假装成功：如实报错，文件本身仍收下
    const msg = e instanceof Error ? e.message : String(e);
    extracted = "";
    return NextResponse.json({ ...saved, extracted, note: `我的感官这次没打通（${msg.slice(0, 120)}）——文件我收下了，信息你先用文字补给我。` });
  }
  return NextResponse.json({ ...saved, extracted });
}
