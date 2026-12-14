# RiskLens — AI 投资组合风险终端

[![CI](https://github.com/TianLu-hub/RiskLens/actions/workflows/ci.yml/badge.svg)](https://github.com/TianLu-hub/RiskLens/actions/workflows/ci.yml)

[English](README.md) · **简体中文**

[在线演示](https://risklens-ai-portfolio-risk-terminal.tianlu923.chatgpt.site/) · [后端健康检查](https://risklens-api-free.onrender.com/health)

RiskLens 是面向股票与 ETF 投资组合的全栈风险分析项目。用户输入股票代码和权重后，可以查看历史风险指标、运行明确标注为假设性的压力测试、比较受约束的优化权重，并通过按时间顺序滚动的样本外回测检验方法。项目用于量化金融学习与展示，**不是交易系统，也不提供个性化投资建议**。

> **数值边界：** 所有金融指标和情景损益都由确定性的 Python 代码计算。默认的“AI 风险官”是免费的规则解释层；可选的服务端 LLM 只负责理解语言及解释已提供的结果，不会虚构或自行计算数值。

## 功能概览

点击页头的 **EN / 中文** 可切换英文和简体中文界面，浏览器会记住你的选择。切换语言不会重置输入或改变计算结果；尚未收录翻译的后端说明保留原文，金额单位仍为美元。

点击指标旁的 ⓘ，可按当前语言查看定义、公式、阅读方式和局限。说明覆盖 VaR、CVaR、SPY Beta、波动率风险贡献等九项指标，与 Python 实现口径对应，不调用 AI 服务。

| 模块 | 已实现功能 |
| --- | --- |
| 组合风险 | 几何年化收益、波动率、Sharpe 估计、历史单日 VaR/CVaR、回撤、相关性、Euler 波动率风险贡献、集中度和规则风险提示。 |
| 组合对比 | 在共同交易日内比较两个组合的累计收益、回撤、七项指标和各持仓的风险贡献，并查看四种假设冲击下的表现。 |
| 压力测试 | 市场、科技、利率和单一股票冲击；简化的历史风格预设；资产及风险因子损益归因；明确披露久期与行业暴露的兜底假设。 |
| 风险官 | 对有限范围的中英文情景表达进行解析，并基于计算结果解释风险；可选 OpenAI Structured Outputs 模式默认关闭。 |
| 因子暴露 | 以 SPY 为市场代理的历史回归：beta、alpha、R²、残差波动率及 60 日滚动 beta；不伪造 SMB/HML。 |
| 组合优化 | 仅做多的最小波动率、最大 Sharpe、风险平价，可设置单一持仓上限；不会自动改动用户组合。 |
| 滚动回测 | 用过去数据拟合、在后续日期测试；模拟权重漂移、月度调仓、可配置交易成本，并与固定目标权重组合比较。 |
| VaR 检验 | 滚动单日历史 VaR 预测、逐日突破记录，以及带中英文解释和小样本提示的 Kupiec 无条件覆盖检验。 |

默认组合：**AAPL 20% · MSFT 20% · NVDA 15% · SPY 25% · TLT 20%**。

浏览器会保留持仓草稿、回看年限和无风险利率。点击 **分析组合** 获取历史结果。勾选 **在本机保存上次分析结果** 后，浏览器还会保存最近一次成功的历史分析。只有输入和后端地址都匹配，刷新页面时才会恢复。**本机快照** 会标明保存时间，行情截至日期另列。点击 **刷新分析** 可重新请求数据。取消勾选会删除保存的结果，保留持仓草稿。能使用同一浏览器配置的人可能读到这些数据。浏览器禁用存储时仍可运行分析。

在 **组合对比** 页面可以试调权重，原组合保持不变。A 默认跟随当前持仓，手动编辑后独立。B 初始为 60% SPY 和 40% BND。点击 **复制 A** 即可在 B 里调整少数持仓。刷新网页后，对比页的临时修改会清除。

两个组合都按目标权重每日再平衡，未计交易成本。计算至少需要 60 个共同交易日的价格，实际样本可能短于所选区间。差值为 B 减 A，百分比之差用百分点表示。四种情景使用压力测试引擎的静态敞口与久期假设，结果不代表预测。

## 系统架构

```mermaid
flowchart TB
    USER[用户：组合与问题] --> UI[React / TypeScript 仪表盘<br/>Vinext + Tailwind + Recharts]
    UI -->|HTTPS 类型化 JSON| API[FastAPI + Pydantic]
    API --> DATA[MarketDataProvider 数据接口]
    DATA --> YF[Yahoo Finance 历史价格]
    DATA --> ALIGN[交易日对齐 + 日收益率<br/>数据质量提示]
    ALIGN --> RISK[风险指标 + SPY 因子回归]
    ALIGN --> OPT[受约束组合优化]
    ALIGN --> BACK[滚动样本外回测]
    ALIGN --> VAR[滚动历史 VaR 检验<br/>Kupiec 覆盖检验]
    API --> STRESS[确定性压力测试引擎]
    API -->|自然语言情景| PARSER[规则解析器或可选 LLM 解析器]
    PARSER -->|经验证的结构化输入| STRESS
    RISK --> RESULTS[Python 计算结果 + 数据来源]
    OPT --> RESULTS
    BACK --> RESULTS
    VAR --> RESULTS
    STRESS --> RESULTS
    RESULTS --> OFFICER[风险官：定性解释]
    OFFICER -->|不独立计算金融数值| API
    RESULTS --> API
    API --> UI
```

自然语言压力测试的计算边界如下：

```mermaid
sequenceDiagram
    participant User as 用户
    participant Parser as 规则解析器 / 可选 LLM
    participant Engine as Python 压力测试引擎
    participant Officer as 风险官
    User->>Parser: “科技股跌 15%，利率升 100 bps 会怎样？”
    Parser->>Engine: 经验证的结构化情景
    Engine-->>Officer: 确定性损益与模型假设
    Officer-->>User: 基于计算证据的解释
```

### 滚动样本外回测

```mermaid
flowchart LR
    TRAIN[此前 504 个日收益<br/>仅用于训练] --> FIT[求解受约束权重]
    FIT --> TEST[随后 21 个日收益<br/>用于前向测试]
    TEST --> RECORD[模拟权重漂移、调仓成本<br/>记录净值]
    RECORD --> ROLL[向前滚动并重新拟合]
    ROLL --> TRAIN
```

每一轮的训练期都在测试期**之前**结束，不会用该轮未来收益求权重。默认向 Yahoo Finance 请求约三年的历史数据：首个训练窗口为 504 个对齐的日收益（约两个交易年），此后约每 21 个交易日重新训练和测试。数据请求缓存 15 分钟；API 会返回实际对齐后的起止日期和观测数量。这里使用的是**历史日数据，不是交易所实时行情**。

**示例结果，并非业绩承诺：** 使用截至 2026-10-14 可取得的数据，默认组合的最小波动率滚动测试覆盖 2025-10-10 至 2026-10-13（253 个前向交易日、13 个窗口）。在模型设定的 10 bps 交易成本下，优化策略的模拟累计收益为 **−0.94%**，固定原目标权重组合为 **+14.06%**。即使优化策略落后，也如实报告；结果会随数据、输入和假设而变化。

### 滚动历史 VaR 检验

对每个测试日 `t`，仅使用此前 `window_days` 个对齐后的组合日收益，即切片 `[t − window_days:t]`，以线性插值计算单日 `VaR_t = −quantile(returns, 1 − confidence_level)`。训练窗口在 `t` 之前结束，不包含当天或之后的收益。只有 `−r_p,t > VaR_t` 时才记为突破；相等不算突破，负的 VaR 阈值会原样保留，不截为零。当前组合权重保持固定，假设每日恢复目标权重且不计交易成本。这是基于历史数据的假设性检验，不代表实际交易，也不保证未来的风险覆盖能力。

默认训练窗口为 252 个日收益（可选范围为 60–1260），其后至少需要 20 个样本外日收益。`data_quality.observations`、`start_date` 和 `end_date` 描述包含训练期在内的全部对齐收益样本；`test_observations`、`test_start` 和 `test_end` 仅描述接受检验的预测日。逐日记录包含训练起止日期、带符号的 VaR 阈值、观测收益／损失及突破标记。数据源元数据原样传递。

名义预期突破比例为 `1 − confidence_level`，预期次数为该比例乘以测试观测数。测试少于 252 天或预期突破次数低于 5 时会给出提示。样本较少、尾部分位精度有限、训练窗口重叠以及收益序列相关性都会限制结果的解释范围。

#### Kupiec 无条件覆盖检验

Python 后端检验观测突破频率是否与名义比例一致。设测试天数为 `N`、突破次数为 `x`、`p0 = 1 − confidence_level`、`p_hat = x/N`：

```text
logL(p) = x × log(p) + (N − x) × log(1 − p)
LR = 2 × [logL(p_hat) − logL(p0)]
p_value = 自由度为 1 的卡方分布右尾概率(LR)
```

零次数对应的对数项定义为零，因此零次突破和全部突破仍能得到有限的统计量。检验显著性水平固定为 **5%**，与所选 VaR 置信水平分别展示。未舍入的 `p_value < 0.05` 时拒绝覆盖原假设，否则显示**不拒绝原假设**，而不是“模型通过”或“安全”。突破过少或过多都可能导致拒绝。前端直接展示后端结论，不自行重新计算。

这是基于独立、固定突破概率伯努利模型的渐近似然比检验。预期突破／未突破次数低于五，以及零次／全部突破时，会另行提示。它不检验突破是否聚集、是否独立，也不检验尾部损失大小；收益序列相关和滚动窗口重叠可能削弱其统计校准。不拒绝原假设不等于证明风险覆盖正确。方法参考：[Kupiec POF 定义及边界公式](https://www.mathworks.com/help/risk/varbacktest.pof.html)、[覆盖与独立性检验的区别](https://www.mathworks.com/help/risk/overview-of-var-backtesting.html)。

## 主要量化定义

设对齐后的资产日收益为 `r_t`，组合权重为 `w`，年化协方差为 `Sigma_ann = 252 × Cov(r)`：

| 指标 | 定义 |
| --- | --- |
| 组合日收益 | `r_p,t = wᵀ r_t` |
| 几何年化收益 | `R_ann = [逐日连乘 (1 + r_p,t)]^(252/T) − 1` |
| 年化波动率 | `sigma_p = sqrt(wᵀ Sigma_ann w)` |
| Sharpe 估计 | `(R_ann − R_f) / sigma_p` |
| 历史 95% 单日 VaR / CVaR | 负的 5% 分位收益 / 该分位以下收益的负均值，按损失口径展示，保留可能为负的数值。 |
| 最大回撤 | `V_t / max(V_s，s ≤ t) − 1` 的最小值；初始净值也计入历史高点。 |
| 波动率风险贡献比例 | `w_i (Sigma_ann w)_i / (wᵀ Sigma_ann w)`，比例之和约为 1。 |
| 有效持仓数 | `1 / sum_i(w_i²)` |
| 债券利率冲击 | 一阶近似 `ΔP/P ≈ −D × Δy`；兜底久期会明确标注。 |
| 单边换手率 | `0.5 × sum_i(abs(w_i,new − w_i,pretrade))`；模型对其两倍的总交易名义金额收取成本。 |

优化使用 SciPy SLSQP，并约束 `sum_i(w_i) = 1`、`w_i ≥ 0`，可选 `w_i ≤ w_max`。最大 Sharpe 使用与界面一致的几何收益估计；风险平价以风险贡献比例相等为目标。非线性目标从多个固定初值求解，**不保证全局最优**。

## 代码结构

```text
backend/
  app/api/             风险分析、压力测试、风险官、优化、回测及 VaR 检验 API
  app/models/          Pydantic 输入输出模型
  app/data/            可替换的 Yahoo Finance 数据接口
  app/risk/            确定性风险、因子、压力测试及滚动 VaR 检验模块
  app/optimization/    优化器与滚动回测模拟
  app/ai/              有边界的解析器与可选 LLM 适配器
  tests/               合成数据单元测试与 API 测试
frontend/
  app/                 页面入口和主题
  components/          仪表盘模块与通用 UI
  lib/                 类型化 API 客户端与明确标注的演示快照
docs/                   简历要点和项目论文
docker-compose.yml
```

## 本地运行

需要 Python 3.12+、Node.js 22.13+ 和 pnpm。在项目根目录分别打开两个终端。

**终端 1 — FastAPI**

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload --env-file .env
```

**终端 2 — 前端**

```bash
cd frontend
cp .env.example .env.development.local
pnpm install
pnpm dev
```

打开 `http://localhost:3000`。后端健康检查：`http://127.0.0.1:8000/health`；交互式 API 文档：`http://127.0.0.1:8000/docs`。本地前端指向 `http://localhost:8000`。默认的确定性模式**不需要 OpenAI API Key**。后端不可用时，预置分析会明确显示为合成数据演示快照。

也可以在项目根目录运行 `docker compose up --build`；前端和 API 分别使用 3000、8000 端口。

## API 与部署

| 接口 | 用途 |
| --- | --- |
| `POST /portfolio/analyze` | 历史组合风险与数据质量。 |
| `POST /portfolio/compare` | 用 `positions_a`、`positions_b` 传入两组代码和权重，共用 `lookback_years`（1、3 或 5 年）和 `risk_free_rate`（小数），返回共同样本与两组结果。 |
| `POST /portfolio/stress-test` | 假设性冲击与损益归因。 |
| `POST /portfolio/optimize` | 样本内优化对比。 |
| `POST /portfolio/backtest` | 按时间顺序的滚动回测。 |
| `POST /portfolio/var-backtest` | 单日历史 VaR 滚动样本外检验及 Kupiec 无条件覆盖检验。 |
| `POST /ai/risk-officer` | 风险解释或情景翻译。 |
| `GET /market/history/{ticker}` | 标准化价格历史。 |
| `GET /health` | 服务状态与版本。 |

`/portfolio/backtest` 请求示例：

```json
{
  "positions": [
    {"ticker": "AAPL", "weight": 0.20},
    {"ticker": "MSFT", "weight": 0.20},
    {"ticker": "NVDA", "weight": 0.15},
    {"ticker": "SPY", "weight": 0.25},
    {"ticker": "TLT", "weight": 0.20}
  ],
  "lookback_years": 3,
  "risk_free_rate": 0.04,
  "objective": "minimum_volatility",
  "max_position_weight": null,
  "training_days": 504,
  "rebalance_days": 21,
  "cost_bps": 10
}
```

`/portfolio/var-backtest` 请求示例：

```json
{
  "positions": [{"ticker": "SPY", "weight": 1.0}],
  "lookback_years": 3,
  "window_days": 252,
  "confidence_level": 0.95
}
```

该请求沿用 `/portfolio/analyze` 的组合输入校验。继承的 `risk_free_rate` 参数可以传入，但不参与计算，因为历史 VaR 使用组合原始收益。

响应中的 `kupiec_test` 包含似然比统计量 `statistic`、`p_value`、自由度、固定显著性水平、后端判定 `reject_null`、名义／观测突破概率、样本／突破次数以及 `warning_codes`。所有数值使用与图表和明细表相同的样本外突破标记。旧后端若未提供此字段，界面显示检验不可用，不生成替代数值。

当前前端部署在 OpenAI Sites，FastAPI 后端部署目标为 Render Free，地址是 `https://risklens-api-free.onrender.com`；顶部健康检查链接可检查当前可用状态。换平台部署时，前端 `NEXT_PUBLIC_API_URL` 应填**公开的 HTTPS 后端地址**，不可填 localhost；后端 `CORS_ORIGINS` 应填准确的前端来源。若启用可选 LLM，`OPENAI_API_KEY` 只能配置在后端。本版本没有用户账户和云端保存组合。

### Render 免费后端

仓库中的 [`render.yaml`](render.yaml) 配置一个免费 Docker Web Service，复用 `backend/Dockerfile`，以 `/health` 检查健康状态，并允许现有 Site 来源跨域访问。`AI_PROVIDER=deterministic` 不调用付费 LLM；无需 API 密钥、数据库或磁盘。自动部署默认关闭，后续后端改动需手动部署。

现有服务通过 Render 的 **New → Web Service → Public Git Repository** 创建，仓库为 `https://github.com/TianLu-hub/RiskLens`，分支为 `main`，使用 Docker，根目录为 `backend`，套餐选择 **Free**。健康检查路径填 `/health`，两个环境变量使用 `render.yaml` 中的值，并关闭自动部署。后续后端发布使用 **Manual Deploy → Deploy latest commit**。新建服务也可从此仓库创建 Blueprint；更新现有服务不需要再创建第二个服务。

若替换部署，复制 Render 实际分配的 HTTPS 地址，验证 `/health` 并运行部署检查。通过后替换前端 `NEXT_PUBLIC_API_URL`，重新构建发布前端，再更新 `backend/scripts/probe_production.sh` 中的目标地址。配置了网址或 GitHub 推送成功，不代表部署已健康运行。

免费服务空闲 15 分钟后休眠，再次访问可能需要约一分钟唤醒。重启会清空内存缓存，Yahoo 仍可能限流。免费托管有月度用量限制，适合个人项目演示，不保证持续可用。参见 Render 的 [Blueprint 说明](https://render.com/docs/blueprint-spec)、[子目录路径规则](https://render.com/docs/monorepo-support)与[免费服务限制](https://render.com/docs/free)。

打开工作台时，页面会发起一次 `GET /health`，让闲置的后端可以在编辑持仓期间启动。该请求不包含持仓，也不会定时轮询。组合分析仍需手动触发。等待超过 4 秒会显示提示，可取消等待，100 秒后自动超时并恢复编辑。取消或超时只影响浏览器等待，已开始的行情请求可能继续执行。

### 上线后检查

在 GitHub 打开 **Actions → Production API check → Run workflow**，选择 `main` 后运行。默认检查线上 API 的健康状态、CORS 和假设压力测试响应。两个复选框可分别启用历史行情分析和 VaR/Kupiec 检查；默认均关闭，避免不必要的 Yahoo 请求。运行摘要会展示结果，失败时也会保留提示。此流程仅手动触发，不需要 API 密钥，也不会部署代码。检查通过**不代表** Render 已运行最新 GitHub 提交。

生成 JSON 报告的运行还会在 **Artifacts → risklens-api-check-RUN_ID-ATTEMPT** 中保存报告，保留 14 天，便于下载比较检查时间、范围和失败前的进度。检查失败时仍上传报告，工作流仍标记失败；安装或参数错误未生成报告时，不创建空文件产物。上传范围仅限经过脱敏的 `risklens-probe.json`，不包含服务器响应正文或环境文件。

安装后端依赖后，在 `backend/` 目录运行：

若要核对某个发布版本，请将后端 `RISKLENS_REVISION` 设置为**实际部署源码的完整 40 位提交 SHA**，再部署或重启该后端。`/health` 会通过 `revision` 返回版本；未设置或格式不合法时返回 `null`，不会直接暴露任意环境变量文本。在下方命令中加入 `--expected-revision 完整提交SHA`，或填写手动工作流的 **expected_revision**。版本缺失或不匹配时，会在压力测试与行情请求前失败；留空则保留原健康检查行为。这只是核对运维填写的版本信息，并非部署产物的真实性证明；不能只改变量、却不部署代码来让检查通过。

```bash
# 检查本地 API 与浏览器来源，不调用 Yahoo 或 LLM
python -m scripts.check_deployment

# 检查线上 API、历史行情分析和滚动 VaR/Kupiec 验证
python -m scripts.check_deployment \
  --api-url https://risklens-api-free.onrender.com \
  --origin https://risklens-ai-portfolio-risk-terminal.tianlu923.chatgpt.site \
  --include-market-data --include-var-backtest --timeout 60
```

工具验证 RiskLens 健康响应、浏览器 CORS 预检、实际响应的跨域头，以及假设压力测试的响应结构。加上 `--include-market-data` 后，还会将默认组合提交到 `/portfolio/analyze`，可能命中缓存或获取 Yahoo 历史数据。不调用 AI、不保存组合、不修改部署设置。

默认压力检查使用固定案例：100% TLT、组合价值 10 万美元、利率上升 100 bps。在明确披露的 16 年兜底久期下，预期收益为 -16%、盈亏为 -16,000 美元、期末价值为 84,000 美元。工具同时核对资产与因子归因及兜底假设，拒绝非有限数值和错误数值类型；即使 HTTP 返回 200，结果不一致也会失败。这些是假设案例的验收值，不是实时久期或预测。如果有意修改久期假设，也需同步更新检查案例。

加上 `--json` 可输出单个机器可读报告，替代终端文字。例如 `python -m scripts.check_deployment --json > deployment-report.json` 保存本地 API 的检查结果；检查线上服务时再加上方的 API／origin 参数。版本 1 报告包含 UTC 开始／结束时间、经过校验的目标地址、可选检查范围、诊断 `messages`、整体 `status` 和失败阶段 `error`。失败时保留之前已完成阶段的信息，后续阶段不会执行；不包含响应正文、请求头或原始异常。`requested_checks.expected_revision` 只是要求核对的 SHA，不是已部署版本的证明。`passed` 仅代表所选检查通过。退出码仍为 0／1；命令参数错误仍向 stderr 输出用法并退出 2，不生成 JSON。默认文字输出不变。

`--include-var-backtest` 可独立启用，检查 `/portfolio/var-backtest` 及该路由的预检和响应跨域头。请求使用默认组合、三年历史、252 日训练窗口和 95% VaR。工具验证 Kupiec 响应结构，将样本数和突破汇总与逐日记录核对，检查训练日期和带符号损失，并核对检验结论是否对应未舍入的 p 值。旧后端缺少 Kupiec 字段时会检查失败；统计检验合法地**拒绝原假设**不会被当作部署失败。此选项可能获取 Yahoo 历史数据，两个行情检查选项均需显式启用。工具不会重新计算 VaR 分位数或 Kupiec 似然比。

退出码 `0` 表示所选检查通过，`1` 表示某项检查失败，`2` 表示命令参数错误。连接失败时检查 API 地址、TLS、超时和服务状态；跨域失败时检查后端 `CORS_ORIGINS`。即使 `/health` 正常，行情分析或 VaR 请求仍可能因数据源不可用而返回 `503`；VaR 的 `422` 可能表示对齐后样本不足。重定向和 HTML 登录页不算健康 API。本工具检查连通性和响应一致性，不替代独立量化正确性审计、行情新鲜度核验或浏览器界面测试。

## 数据来源与样本

各后端进程按股票代码和精确日期区间缓存通过校验的行情，有效期为 15 分钟，默认最多保留 128 条。命中缓存不会延长有效期，容量满后淘汰最久未使用的条目。新增一只股票时，通常只需补取该股票的行情。每次分析都会重新对齐原始序列，再填补缺口并计算收益率。若新旧行情的复权口径不一致，会重新下载整组数据。部分命中时，**数据详情** 会分别列出复用和新获取的股票。时间按样本中最早的获取时间显示，全部命中时 `cache_hit` 才为真。

组合分析、优化、配置回测和 VaR 验证通过 `Server-Timing` 响应头提供毫秒计时。`market` 包括行情请求、缓存查询、交易日对齐及单独获取基准的时间。`analytics` 统计其余分析工作。浏览器的请求总耗时统计至 JSON 解析完成，包含网络和启动等待。演示数据和恢复的快照不显示本次耗时。系统不会向第三方监测服务发送这些计时。

相关性无法计算时，API 返回 `null`，热力图显示 **N/A**。这也适用于收益恒定资产的对角线。相关性排名排除未定义的资产对，保留实际测得的零相关。

同一后端进程内，股票列表和日期范围相同的并发请求共享一次行情下载，每个请求各自拿到独立副本。已有缓存可直接读取。当前版本的 yfinance 在多个请求之间共享内部状态，因此不同批次会依次下载。等待下载权限最多 10 秒，等待同一批次的结果最多 30 秒，超时会返回可重试的 `503`。这些限制不代表整个分析的最长耗时。

Yahoo 批量下载可能把网络故障隐藏为空的证券列。RiskLens 仅对缺失历史逐个重试一次，使用能返回异常的单一证券接口；单次网络请求超时为 10 秒，每次组合请求最多补取五个代码。原因不明的空响应、超时、限流或缺失时区元数据返回 `503`，不会直接声称代码无效。只有 Yahoo 明确返回无数据时才按无价格历史处理（分析接口 `422`，行情接口 `404`）；格式错误的代码会在抓取前被拒绝。这些响应不能证明证券不存在。失败不写入缓存，也不会用合成价格代替真实行情。重试不能保证 Yahoo 始终可用，超时限制针对单次网络请求，不是整个组合分析。

中英文数据面板区分历史日度行情、合成演示数据和假设模型结果。分析、优化、组合回测及 VaR 检验响应包含可选的 `data_quality.provenance`，记录数据源获取时间（UTC）、缓存命中及有效期、价格口径、对齐后的价格日期和逐资产覆盖信息。缓存命中保留最初获取时间，不代表新报价。旧后端未提供元数据时显示“未提供”，不编造时间。

实际样本数量指**日收益观测数**，不是价格行数，也不等于请求年数。回测样本包含训练和测试数据，样本外测试天数另行显示。缺失统计仅基于数据源返回的日期，不是完整交易日历核验。短缺口最多前向填充三行，仍不完整的日期被剔除；界面披露保留样本的填充数量及各资产最后有效价格日期。本次不改变计算公式或现有对齐规则。

Yahoo 价格校验区分缺失观测和非法值。零价、负价、无穷值、非数值、布尔值或复数会在对齐与缓存前被拒绝；相关 API 返回 `503`，不会继续用异常数据计算。缺失观测仍按已披露的缺口处理规则处理。这项校验不能识别所有错误报价，也不代表已与其他数据源交叉验证。

组合回测和 VaR 回测还会在数据接口边界校验已对齐的历史。日期乱序或重复、缺少证券列、价格非有限或非正时返回 `503`，不会在回测内部排序、填充或删除观测。空历史或仅一条价格返回样本不足的 `422`。这能在更换数据源时保护训练／测试的时间顺序，但不能证明底层数据是当时可得的数据，也不能消除选样偏差。

## 测试

```bash
cd backend
.venv/bin/pytest -q
.venv/bin/ruff check app scripts tests

cd ../frontend
pnpm lint
pnpm test
pnpm build
```

后端测试使用确定性的合成价格数据，不依赖 Yahoo Finance 或 LLM 账户。部署检查工具的测试同样使用进程内 API 和模拟网络。当前测试结果以 CI 为准；上线后可用上述可选检查单独验证真实行情链路。

## 局限性与后续方向

- 历史 VaR/CVaR、beta 和拟合权重描述的是选定样本，不能预测未来损失或收益。
- 优化面板是样本内对比；独立的滚动回测面板只是按时间顺序进行的**假设性模拟**，并非实际成交记录。今天选定的股票可能带有事后选择偏差。
- 模拟的收盘价执行与固定 bps 成本未覆盖买卖价差、滑点、市场冲击、税费及幸存者偏差修正。
- 历史风格压力测试只是简化的线性冲击，不能精确重现真实事件。科技暴露和债券久期均为已披露的兜底假设，而非实时持仓数据或实时测量值。
- 因子模型目前仅以 SPY 为市场代理；SMB、HML、动量等因子须接入可靠数据后才能展示。
- 当 SPY 作为可选基准单独获取时，日期异常、价格缺失／非法或获取失败会使因子暴露显示为不可用，但保留有效的组合风险分析，不编造替代 beta。如果 SPY 本身是组合持仓，其价格参与核心计算，不适用这条可选基准降级规则。
- 滚动 beta 会省略基准收益方差非有限或不高于 `1e-18` 的窗口，单位为日收益小数的平方，与全样本 beta 使用相同阈值。省略表示无法提供估计，不代表风险暴露为零；方差恢复后继续输出有效窗口，全样本估计仍可能可用。
- Yahoo Finance 数据可能延迟、修订、缺失或暂时不可用；系统会对齐日期、给出警告，并在只能使用未调整收盘价时披露降级。
- 后续研究可加入成交延迟与滑点敏感性、更可靠的因子数据，以及跨训练窗口和市场环境的稳健性检验。只有需要保存组合时才有必要增加持久化。

**仅供教育和研究使用，不构成个性化投资建议。**
