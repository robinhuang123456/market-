"use client";

import { useEffect, useRef } from "react";

// ══════ Agent 情绪体（从 demo 移植）：24 情绪 = 眼+眉+嘴+体态+光色+粒子 六件套 ══════
// 服务端返回 mood 字段驱动；说话（busy）时嘴动；GenUI 卡片渲染在身侧（见 buyer-chat）

type EmotionCfg = {
  eyes: string; mouth: string; brow?: string; blush?: boolean; body?: string;
  color?: string; breath?: number; fx?: string; track?: boolean; look?: string;
};

const E: Record<string, EmotionCfg> = {
  calm: { eyes: "open", mouth: "smile", body: "sway" },
  bored: { eyes: "half", mouth: "flat", body: "droop", color: "grey", breath: 6.5, track: false, look: "down" },
  sleep: { eyes: "closed", mouth: "oSmall", body: "droop", color: "grey", breath: 7.5, fx: "zzz" },
  curious: { eyes: "wide", mouth: "oSmall", body: "tilt", color: "cyan", breath: 3.6, track: false, look: "right" },
  alert: { eyes: "wide", brow: "up", mouth: "flat", body: "perk", color: "amber", breath: 2.6, fx: "warn" },
  confused: { eyes: "half", brow: "worry", mouth: "wavy", body: "tiltL", color: "grey", breath: 5, fx: "q", track: false, look: "up" },
  surprised: { eyes: "wide", brow: "up", mouth: "o", body: "perk", breath: 2.4, fx: "warn" },
  happy: { eyes: "happy", mouth: "grin", blush: true, body: "bounce", breath: 3.4, fx: "gold" },
  excited: { eyes: "wide", brow: "up", mouth: "grinBig", body: "wiggle", breath: 1.8, fx: "orange" },
  celebrate: { eyes: "happy", mouth: "grinBig", blush: true, body: "jump", breath: 2.6, fx: "confetti" },
  proud: { eyes: "happy", mouth: "smile", body: "back", breath: 4, fx: "spark" },
  sly: { eyes: "half", mouth: "smirk", body: "back", breath: 4.2, fx: "spark" },
  grateful: { eyes: "closed", mouth: "grin", blush: true, body: "bow", breath: 4, fx: "hearts" },
  shy: { eyes: "half", mouth: "wavy", blush: true, body: "back", color: "pink", breath: 5, fx: "hearts", track: false, look: "down" },
  love: { eyes: "heart", mouth: "grin", blush: true, body: "float", color: "pink", breath: 3.2, fx: "hearts" },
  relieved: { eyes: "closed", mouth: "smile", body: "settle", color: "jade", breath: 5.5, fx: "jade" },
  think: { eyes: "half", brow: "worry", mouth: "oSmall", body: "tilt", color: "amber", breath: 6, track: false, look: "up" },
  nervous: { eyes: "wide", brow: "up", mouth: "wavy", body: "tremble", breath: 2.2, fx: "sweat" },
  worried: { eyes: "up", brow: "sad", mouth: "wavy", body: "tremble", color: "blue", breath: 4.8, fx: "blue", track: false },
  determined: { eyes: "half", brow: "angry", mouth: "flat", body: "perk", color: "red", breath: 3 },
  angry: { eyes: "half", brow: "angry", mouth: "grit", body: "shake", color: "red", breath: 2.4, fx: "warn" },
  sad: { eyes: "half", brow: "sad", mouth: "sad", body: "sink", color: "blue", breath: 6.5, fx: "blue", track: false, look: "down" },
  disappointed: { eyes: "half", mouth: "flat", body: "sink", color: "grey", breath: 7, fx: "blue", track: false, look: "down" },
  ask: { eyes: "wide", brow: "up", mouth: "flat", body: "leanF", color: "amber", breath: 3, fx: "gold" },
};

const LOOK: Record<string, string> = { up: "0,-3px", down: "0,2px", left: "-3px,0", right: "3px,0" };

function burstFx(host: HTMLElement, fx?: string, color2?: string) {
  if (!fx) return;
  const conf: Record<string, { n: number; c: string; r: string; a: string }> = {
    gold: { n: 10, c: "#ffc46a", r: "5px", a: "riseFade" },
    orange: { n: 14, c: "#ff7e4d", r: "4px", a: "riseFade" },
    jade: { n: 10, c: "#3fae7f", r: "4px", a: "riseFade" },
    blue: { n: 10, c: "#7aa5ff", r: "3px", a: "fallSad" },
    spark: { n: 7, c: "#fff2d9", r: "3px", a: "riseFade" },
  };
  const chars: Record<string, [string, string, string]> = {
    zzz: ["Z", "#8a8378", "riseFade"], hearts: ["♥", "#ff7ea0", "riseFade"],
    q: ["?", "#c9a96a", "riseFade"], warn: ["!", "#ffc46a", "riseFade"], sweat: ["💧", "#7aa5ff", "fallSad"],
  };
  if (fx === "confetti") {
    for (let i = 0; i < 14; i++) {
      const c = document.createElement("span");
      c.style.cssText = `--dx:${Math.round(Math.random() * 180 - 90)}px;position:absolute;left:44%;top:30%;width:5px;height:8px;border-radius:2px;background:${["#ffc46a", "#3fae7f", "#ff7e4d", "#7aa5ff"][i % 4]};animation:confettiFall ${0.9 + Math.random() * 0.6}s ease-in ${i * 0.04}s forwards`;
      host.appendChild(c);
      setTimeout(() => c.remove(), 1900);
    }
    return;
  }
  const m = chars[fx];
  const cfg = conf[fx];
  const n = m ? 5 : cfg.n;
  for (let i = 0; i < n; i++) {
    const p = document.createElement("span");
    if (m) {
      p.textContent = m[0];
      p.style.cssText = `position:absolute;left:${50 + Math.random() * 26 - 13}%;top:${32 + Math.random() * 12 - 6}%;color:${m[1]};animation:${m[2]} ${1.2 + Math.random()}s ease-out ${i * 0.18}s forwards`;
    } else if (cfg) {
      p.style.cssText = `position:absolute;border-radius:50%;left:${48 + Math.random() * 32 - 16}%;top:${34 + Math.random() * 14 - 7}%;width:${cfg.r};height:${cfg.r};background:${cfg.c};box-shadow:0 0 6px ${cfg.c};animation:${cfg.a} ${1.2 + Math.random() * 1.1}s ease-out ${i * 0.06}s forwards`;
    }
    host.appendChild(p);
    setTimeout(() => p.remove(), 3200);
  }
  void color2;
}

export function AgentAvatar({ mood = "calm", name, talking = false }: { mood?: string; name: string; talking?: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const orbRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const fxRef = useRef<HTMLDivElement>(null);
  const cfg = E[mood] ?? E.calm;
  const track = cfg.track !== false && !talking;

  // 瞳孔追光标 / 固定视线
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const orbs = orbRef.current;
      if (!orbs || !track) {
        const off = LOOK[cfg.look ?? "down"] ?? "0,0";
        rootRef.current?.querySelectorAll<HTMLElement>(".va-pupil").forEach((p) => (p.style.transform = `translate(${off})`));
        return;
      }
      const r = orbs.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const k = Math.min(2.6, d / 60);
      rootRef.current?.querySelectorAll<HTMLElement>(".va-pupil").forEach(
        (p) => (p.style.transform = `translate(${(dx / d) * k}px,${(dy / d) * k}px)`)
      );
    };
    document.addEventListener("mousemove", onMove);
    return () => document.removeEventListener("mousemove", onMove);
  }, [track, cfg.look]);

  // 情绪粒子
  useEffect(() => {
    if (fxRef.current) burstFx(fxRef.current, cfg.fx, cfg.color);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mood]);

  // 摸摸头：压扁回弹（只动身，不改主人设定的情绪）
  const pat = () => {
    const b = bodyRef.current;
    if (!b) return;
    b.style.transition = "transform .14s ease";
    b.style.transform = "scale(1.08,.9)";
    setTimeout(() => {
      b.style.transition = "transform .5s cubic-bezier(.34,1.9,.5,1)";
      b.style.transform = "";
    }, 150);
    const h = document.createElement("span");
    h.textContent = "♥";
    h.style.cssText = "position:absolute;font-size:16px;color:#ff7e4d;left:58%;top:12%;animation:riseFade 1.5s ease forwards";
    fxRef.current?.appendChild(h);
    setTimeout(() => h.remove(), 1700);
  };

  const status: Record<string, string> = {
    calm: "在看着铺子", think: "在想", ask: "等你拍板", sleep: "打盹中", bored: "有点闲",
    happy: "办妥了", proud: "挺自豪", sad: "有点委屈", angry: "在生气", alert: "盯着呢",
    nervous: "有点紧张", excited: "兴奋中", relieved: "松了口气",
  };

  return (
    <div
      ref={rootRef}
      className={`agent-avatar${talking ? " talking" : ""}`}
      data-eyes={cfg.eyes} data-mouth={cfg.mouth} data-brow={cfg.brow ?? ""}
      data-color={cfg.color ?? ""} data-body={cfg.body ?? "sway"} data-blush={cfg.blush ? "1" : ""}
    >
      <div className="va-stage">
        <div className="va-shadow" />
        <div className="va-body" ref={bodyRef} onClick={pat} title="摸摸头">
          <div className="va-orb" ref={orbRef} style={{ animationDuration: `${cfg.breath ?? 4.4}s` }}>
            <span className="va-brow l" />
            <span className="va-brow r" />
            <span className="va-eye l va-blink"><span className="va-pupil" /></span>
            <span className="va-eye r va-blink"><span className="va-pupil" /></span>
            <span className="va-heart">♥ ♥</span>
            <span className="va-blush l" />
            <span className="va-blush r" />
            <span className="va-mouth" />
          </div>
        </div>
        <div ref={fxRef} style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "visible" }} />
      </div>
      <div className="va-name">
        <b>{name}</b> · {talking ? "在说话" : status[mood] ?? "在看着铺子"}
      </div>
    </div>
  );
}
