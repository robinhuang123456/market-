# 宪法回归测试：主干全链路（改动后必跑）
$B = "http://localhost:3200"
$tmp = $env:TEMP
$ck = "$tmp\mk-t.txt"
$script:pass = 0; $script:fail = 0

function WriteBom($f, $s) { [IO.File]::WriteAllText($f, $s, (New-Object Text.UTF8Encoding $true)) }
function Check($name, $ok, $detail) {
  if ($ok) { $script:pass++; Write-Host "PASS  $name" }
  else { $script:fail++; Write-Host "FAIL  $name  -- $detail" }
}
function Post($path, $body) {
  $f = "$tmp\mk-t-body.json"
  WriteBom $f $body
  curl.exe -s -b $ck -H "Content-Type: application/json" --data-binary "@$f" "$B$path"
}

# 0. 登录
node -e "const Database=require('C:/Users/Administrator/Documents/Trae-CN/temp_20261202_01/market/node_modules/node-sqlite3-wasm').Database; const db=new Database('C:/Users/Administrator/Documents/Trae-CN/temp_20261202_01/market/data/market.db'); db.run('DELETE FROM buyer_briefs'); db.close();"
WriteBom "$tmp\mk-t-login.json" '{"username":"demo","password":"demo1234"}'
curl.exe -s -c $ck -H "Content-Type: application/json" --data-binary "@$tmp\mk-t-login.json" "$B/api/auth" | Out-Null
Check "登录门" (Test-Path $ck) "cookie 未下发"

# 1. A2A 节点名片（官方 0.3.0）
$card = curl.exe -s "$B/.well-known/agent-card.json" | ConvertFrom-Json
Check "A2A名片" ($card.protocolVersion -eq "0.3.0" -and $card.skills.Count -ge 1) "协议/技能异常"

# 2. MCP：完整握手 + 红线拒绝
WriteBom "$tmp\mk-t-mcp.json" '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"1.0"}}}'
$mcp = curl.exe -s -X POST "$B/api/mcp" -H "Content-Type: application/json" --data-binary "@$tmp\mk-t-mcp.json"
Check "MCP握手" ($mcp -match "serverInfo") "initialize 异常"
WriteBom "$tmp\mk-t-call.json" '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"negotiate","arguments":{"listing_ref":"1","item":"手工茶盏","offer":50}}}'
$mc = curl.exe -s -b $ck -H "Content-Type: application/json" --data-binary "@$tmp\mk-t-call.json" "$B/api/mcp"
Check "MCP红线" ($mc -match "无权|底价|拒绝|没有") "低价未拒"

# 3. 访谈拟稿（口语卖货一轮出全稿）
$iv = Post "/api/interview" '{"text":"卖一辆旧自行车，最少300","draft":{"category":"general","items":[]}}'
Check "访谈拟稿" (($iv | ConvertFrom-Json).reply -match "拟好") "未主动拟稿"

# 3b. LLM 驱动访谈（规则接不住的长尾口语：中文数字金额 + 成色 + 口语出价）
# 断言：要么模型抽出底价2500+成色，要么诚实追问底价——绝不准编造
$iv3 = Post "/api/interview" '{"text":"那台Surface平板用了三年，当初七千多买的，屏幕有个小亮点，收两千五就出","draft":{"category":"general","items":[]}}'
$j3 = $iv3 | ConvertFrom-Json
$llmOk = $j3.done -and $j3.draft.items[0].base_price -eq 2500 -and ($j3.draft.notes -match "亮点")
$honestAsk = (-not $j3.done) -and ($j3.reply -match "想卖多少")
Check "LLM拟稿" ($llmOk -or $honestAsk) "长尾口语没接住也没诚实追问"

# 4. 购入价折旧估价（拟人化后断言语义标记：折旧/购入价/年限/推算）
$iv2 = Post "/api/interview" '{"text":"5999买的，用了2年，你看能卖多少","draft":{"listing_name":"笔记本电脑","category":"general","items":[]}}'
$r2 = ($iv2 | ConvertFrom-Json).reply
Check "折旧估价" ($r2 -match "折旧|购入价|年限|推|估") "未估价"
# 4b. 低价购入求估价：「60元买的，不知道能卖多少钱」→ 折旧估价不追问（2位数购入价也要接住）
$j2b = (Post "/api/interview" '{"text":"我有一个玩具手枪要卖，二手的，60元买的，我不知道能卖多少钱","draft":{"category":"general","items":[]}}' | ConvertFrom-Json)
Check "低价求估" ($j2b.done -and $j2b.draft.items[0].ref_price -eq 43.2) "没估价还在问底价"

# 4c. 拟人回复：拟稿后追问「还能值这么多钱吗」→ 解释来历，不复读模板，草稿数字不变
$dr3 = $j2b.draft | ConvertTo-Json -Compress -Depth 5
$f3 = "$tmp\mk-t-estq.json"
WriteBom $f3 ('{"text":"还能值这么多钱吗","draft":' + $dr3 + ',"history":[{"role":"assistant","content":"我替你拟好了【玩具手枪】锚价43.2底价37"}]}')
$j3 = (curl.exe -s -b $ck -H "Content-Type: application/json" --data-binary "@$f3" "$B/api/interview" | ConvertFrom-Json)
Check "拟人回复" (
  $j3.reply -match "购入价|折旧|按.*年|估" -and
  $j3.reply -notmatch "最少想卖多少" -and
  $j3.reply -ne $j2b.reply -and
  $j3.draft.items[0].base_price -eq $j2b.draft.items[0].base_price
) "追问被复读或数字被改"

# 5. 诚实呈现：买不存在的东西（需求卡拟好后开找，意图零命中不准拿预算凑数）
$ch = Post "/api/chat" '{"message":"帮我买宇宙飞船，预算99999999"}'
$ch4 = Post "/api/chat" '{"briefCommit":true}'
$r5 = ($ch4 | ConvertFrom-Json).reply
Check "诚实呈现" ($r5 -match "没有|找不到|不假装|没搜到") "假装有货？"

# 6. 在售货架 GenUI（真实数据卡片，不泄漏 JSON）
$ch2 = Post "/api/chat" '{"message":"列出我现在在售的商品"}'
$j6 = $ch2 | ConvertFrom-Json
$grid = $j6.viz.elements.PSObject.Properties | Where-Object { $_.Value.type -eq "ListingGrid" }
Check "在售货架" ($null -ne $grid -and $j6.reply -notmatch '"root"') "无卡片或JSON泄漏"

# 7a. 买方需求访谈：缺支付红线 → 追问（Agent 永不代填红线）
$ch3a = Post "/api/chat" '{"message":"帮我买手工茶盏"}'
$j7a = $ch3a | ConvertFrom-Json
Check "买方梳理" (($j7a.reply -match "红线|最多|出多少") -and ($j7a.reply -notmatch '"elements"')) "未追问红线或JSON泄漏"

# 7b. 补上红线 → 出需求卡（BuyerBriefCard，拟稿-确认）
$ch3b = Post "/api/chat" '{"message":"150，直接付"}'
$j7b = $ch3b | ConvertFrom-Json
$briefCard = $j7b.viz.elements.PSObject.Properties | Where-Object { $_.Value.type -eq "BuyerBriefCard" }
Check "需求卡" ($null -ne $briefCard -and $j7b.reply -match "确认开找|拟好") "无需求卡或未拟稿"

# 7c. 确认开找：匹配卡（逐条命中/未命中）+ 成交或审批，不出代码
$ch3c = Post "/api/chat" '{"briefCommit":true}'
$j7c = $ch3c | ConvertFrom-Json
$matchCard = $j7c.viz.elements.PSObject.Properties | Where-Object { $_.Value.type -eq "MatchCard" }
Check "需求开找" ($j7c.reply -match "成交|拍板|确认|拿不准|红线|没有符合" -and $null -ne $matchCard -and $j7c.reply -notmatch '"elements"') "无匹配卡或JSON泄漏"

# 8. 卖家审批队列可达
$ap = curl.exe -s -b $ck "$B/api/approvals"
Check "审批队列" ($ap -match "pending|approvals|\[\]") "接口异常"

# 9. 网络发现：验真收录 + 不可达诚实离线
$reg1 = Post "/api/a2a/registry" '{"url":"http://localhost:3200"}'
$reg2 = Post "/api/a2a/registry" '{"url":"http://localhost:3999"}'
$set = curl.exe -s -b $ck "$B/api/settings" | ConvertFrom-Json
$me = $set.peers | Where-Object { $_.url -match ":3200" }
$dead = $set.peers | Where-Object { $_.url -match ":3999" }
Check "网络发现" (($reg1 | ConvertFrom-Json).verified -eq $true -and $me.reachable -eq $true -and $dead.reachable -eq $false) "验真/诚实离线异常"

# 9b. 节点自动发现：启动巡网报告已落库（引擎自跑）+ 种子配置往返 + 不可达种子诚实标离
$st2 = curl.exe -s -b $ck "$B/api/settings" | ConvertFrom-Json
Post "/api/settings" '{"seeds":"http://localhost:59999"}' | Out-Null
$st2 = curl.exe -s -b $ck "$B/api/settings" | ConvertFrom-Json
$seedOk = ($st2.seeds -contains "http://localhost:59999")
Post "/api/settings" '{"seeds":""}' | Out-Null
$deadPeer = $st2.peers | Where-Object { $_.url -eq "http://localhost:59999" }
Check "自动发现" ($null -ne $st2.discovery -and $seedOk -and $null -ne $deadPeer -and $deadPeer.status -eq "offline") "引擎未自跑/种子往返失败/死节点没标离"

# 10. 记忆生长
Post "/api/chat" '{"message":"我喜欢手冲咖啡，不要速溶"}' | Out-Null
$pr = Post "/api/chat" '{"message":"我喜欢什么咖啡？"}'
Check "记忆" (($pr | ConvertFrom-Json).reply -match "手冲|咖啡") "记不住"

# 10b. 短期记忆：同一会话接着说，管家必须接得住上文（历史消息注入 LLM）
$chS1 = (Post "/api/chat" '{"message":"我最近想入手一个蓝色的手工马克杯"}' | ConvertFrom-Json)
$fS2 = "$tmp\mk-t-short.json"
WriteBom $fS2 ('{"conversationId":' + $chS1.conversationId + ',"message":"我刚才说想要什么颜色的杯子？"}')
$prS = (curl.exe -s -b $ck -H "Content-Type: application/json" --data-binary "@$fS2" "$B/api/chat" | ConvertFrom-Json)
Check "短期记忆" ($prS.reply -match "蓝色") "上一句就忘"

# 15. 互联网行情：没 Key 必须诚实直说（有 Key 则真搜），绝不编行情
$s = Post "/api/search" '{"query":"手工茶盏 行情"}' | ConvertFrom-Json
Check "互联网行情" (($s.engine -in @("tavily","ark")) -or ($s.engine -eq "none" -and $s.note -match "没接上|未配置|没激活|Key|搜索服务|没通")) "没Key还不直说？"

# 16. 承运商轨迹：没 Key 必须诚实降级回手动登记（有 Key 则查官方），绝不编轨迹
$c = Post "/api/carrier" '{"carrier":"申通","tracking_no":"777000000000000"}' | ConvertFrom-Json
Check "承运商轨迹" (($c.engine -eq "kdniao") -or ($c.engine -eq "none" -and $c.note -match "没接上|未配置|Key|快递鸟")) "没Key还不直说？"

# 17. 需求梳理升级：目标语言（能打LOL）+ 预算开放（不逼数字）→ 诚实开找
$chA = Post "/api/chat" '{"message":"想买一台能打英雄联盟的笔记本"}'
$jA = $chA | ConvertFrom-Json
Check "目标梳理" (($jA.reply -match "英雄联盟|用途") -and ($jA.reply -match "出多少|红线|不知道")) "没接住目标语言或没问预算"
# 17b. 行情问句：主人问市场价/配置 → 有搜索时先摆真实行情，再问红线（不拿红线问题敷衍）
$chM = (Post "/api/chat" '{"message":"我想买一个可以玩英雄联盟的笔记本电脑，现在市场上这样的电脑要多少钱，什么配置"}' | ConvertFrom-Json)
Check "行情先摆" (($chM.reply -match "英雄联盟") -and ($chM.reply -match "行情|价格|来源|¥|元") -and ($chM.reply -match "出多少|红线")) "行情没摆或红线丢失"
$chB = Post "/api/chat" '{"message":"不知道预算，先看便宜的"}'
$jB = $chB | ConvertFrom-Json
Check "预算开放" (($jB.reply -match "开放|拟好") -and ($jB.reply -notmatch '"elements"')) "预算开放没通"
$chC = Post "/api/chat" '{"briefCommit":true}'
$jC = $chC | ConvertFrom-Json
Check "诚实开找" (($jC.reply -match "确认买|拍板|成交|没有符合|不假装|问遍") -and ($jC.reply -notmatch '"elements"')) "开找结果不诚实或JSON泄漏"

# 26. 模型路由：「出售物」陷阱词是查询，不进上架访谈
$rt1 = (Post "/api/route" '{"text":"我有几个出售物"}' | ConvertFrom-Json)
Check "模型路由·查询" ($rt1.intent -eq "query") "路由错: $($rt1.intent)"

# 27. 查询回答：真实数字，不追问起名
$q1 = (Post "/api/chat" '{"message":"我有几个出售物"}' | ConvertFrom-Json)
Check "查询回答" (($q1.reply -match "\d") -and ($q1.reply -notmatch "起个名|最少想卖")) "没答数字或进访谈"

# 28. 模型路由：访谈进行中补充信息（只说个数字）→ 继续访谈
$iv4 = Post "/api/interview" '{"text":"我有一个旧台灯要卖，30元买的","draft":{"category":"general","items":[]}}'
$j4 = $iv4 | ConvertFrom-Json
$dr4 = $j4.draft | ConvertTo-Json -Compress -Depth 5
$f4 = "$tmp\mk-t-route2.json"
WriteBom $f4 ('{"text":"50","draft":' + $dr4 + ',"history":[{"role":"assistant","content":"最少想卖多少"}]}')
$rt2 = (curl.exe -s -b $ck -H "Content-Type: application/json" --data-binary "@$f4" "$B/api/route" | ConvertFrom-Json)
Check "模型路由·访谈续" ($rt2.intent -eq "sell") "没接住访谈补充: $($rt2.intent)"

# 29. 下架工具：注册→对话下架→回复含「已下架」（能力补齐，不诚实借口）
$cm5 = "$tmp\mk-t-commit.json"
WriteBom $cm5 '{"commit":true,"draft":{"listing_name":"测试相机","category":"general","guarantee_text":"货不对板包退","items":[{"name":"测试相机","ref_price":500,"base_price":200}]}}'
Post "/api/interview" (Get-Content $cm5 -Raw) | Out-Null
$ch5 = (Post "/api/chat" '{"message":"把测试相机下架"}' | ConvertFrom-Json)
Check "下架工具" (($ch5.reply -match "下架") -and ($ch5.reply -notmatch "没有.*工具|办不了")) "下架没执行"
# 29b. 下架后货架真实减少：查询回答里不该再出现「测试相机」
$q2 = (Post "/api/chat" '{"message":"我有几个出售物"}' | ConvertFrom-Json)
Check "下架生效" ($q2.reply -notmatch "测试相机") "货架没少"

Write-Host ""
Write-Host "==== $script:pass PASS / $script:fail FAIL ===="
