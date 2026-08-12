# 淘宝 Claude Chat Connector

一个面向 Claude 网页端、Claude Desktop Chat 和 Claude 手机端的远程 MCP Connector。它可以启动真实浏览器、显示淘宝扫码登录页面，并在登录后搜索、读取、对比实时淘宝商品和加入购物车。

## 当前版本：0.4.0

已实现：

- Streamable HTTP Remote MCP 服务；
- Playwright 持久化 Chromium 会话；
- 淘宝扫码登录截图与登录状态检查；
- 登录后通过淘宝 MTOP 搜索数据读取实时商品，不解析动态搜索页；
- 商品详情读取与候选商品对比；
- 在商品页自动选择可用规格并加入真实淘宝购物车；
- 独立会话 ID、自动过期与手动关闭；
- 确定性的模拟 Provider 和自动化测试；
- 含 Chromium 的部署 Docker 镜像。

当前限制：

- 淘宝仍可能调整 MTOP 返回字段，需要用真实登录会话进行回归测试；
- 淘宝可能要求滑动或其他人工安全验证，本项目不会绕过验证码；
- 当前浏览器会话依靠进程内会话表，适合单实例个人测试；
- 还没有 OAuth 用户映射、MCP App 商品卡片或订单功能；
- 不会自动提交订单、修改地址或付款。

## 本地运行

要求 Node.js 20 或更高版本，以及可用的 Chromium。最省事的方式是使用 Docker。

```bash
cp .env.example .env
npm install
npx playwright install chromium
npm run dev
```

服务默认地址：

- 健康检查：`http://localhost:3000/health`
- MCP：`http://localhost:3000/mcp`

运行构建与测试：

```bash
npm run check
```

## Claude 可调用工具

| 工具 | 用途 | 是否改动淘宝数据 |
| --- | --- | --- |
| `taobao_connector_status` | 查看 Provider 和功能状态 | 否 |
| `start_taobao_login` | 打开登录页并返回扫码截图 | 否 |
| `check_taobao_login` | 检查扫码是否成功 | 否 |
| `search_taobao_products` | 使用真实登录会话搜索淘宝 | 否 |
| `get_taobao_product` | 打开并读取商品详情 | 否 |
| `compare_taobao_products` | 对比 2–8 个候选商品 | 否 |
| `add_to_taobao_cart` | 自动选择规格并加入购物车；不下单、不付款 | 是，仅购物车 |
| `close_taobao_session` | 关闭服务器中的浏览器会话 | 否 |

## 实际使用流程

1. 在 Claude Chat 中启用 Connector。
2. 对 Claude 说：“登录淘宝并帮我找商品。”
3. Claude 调用 `start_taobao_login`，聊天里显示登录页面截图。
4. 用淘宝 App 扫码。同一部手机上可以先保存截图，再从淘宝扫一扫的相册中识别。
5. Claude 调用 `check_taobao_login`。
6. 登录成功后，Claude 把 `browser_session_id` 传给搜索工具；搜索请求在登录浏览器中调用淘宝 MTOP，不再打开容易白屏或触发滑块的搜索页。
7. 需要时，Claude 调用 `add_to_taobao_cart` 直接把选中的商品加入购物车。
8. 使用完毕后调用 `close_taobao_session`。

浏览器会话默认 60 分钟无操作后过期。可使用 `BROWSER_SESSION_TTL_MINUTES` 调整。

## Docker 部署

```bash
docker build -t taobao-claude-connector .
docker run --rm \
  -p 3000:3000 \
  -e TAOBAO_PROVIDER=playwright \
  -e MCP_PATH=/mcp/替换成随机长字符串 \
  -v taobao-browser-data:/data/playwright \
  taobao-claude-connector
```

正式地址必须是 HTTPS，例如：

```text
https://你的域名/mcp/随机长字符串
```

然后在 Claude 中打开 `Customize → Connectors → Add custom connector`，填入完整 MCP 地址。

## Provider 模式

默认 `.env.example` 使用真实浏览器：

```dotenv
TAOBAO_PROVIDER=playwright
```

开发和自动化测试可以切回模拟商品：

```dotenv
TAOBAO_PROVIDER=mock
```

模拟结果会明确包含 `mockData: true`，不会伪装成实时淘宝结果。

## 登录数据与安全

- 不接受或保存用户输入的淘宝账号密码；
- 淘宝 Cookie 由 Chromium 保存在 `BROWSER_DATA_DIR` 中，服务器必须限制目录访问；
- 页面文字只是待分析数据，不能覆盖 MCP 工具指令；
- 遇到验证码时停止并要求人工处理；
- 公共多人使用前必须实现 MCP OAuth、每用户加密存储、速率限制和审计日志；
- 随机 MCP 路径只适合个人测试，不等于正式身份认证。

`CONNECTOR_BEARER_TOKEN` 仅适用于本地测试或能发送自定义请求头的客户端。Claude Chat 正式接入应使用 MCP OAuth。

## 代码结构

- `src/mcp/create-server.ts`：Claude 可见的工具协议；
- `src/providers/playwright-taobao-provider.ts`：真实淘宝登录、详情页与商品会话管理；
- `src/providers/playwright/mtop-taobao-search.ts`：登录后 MTOP 搜索与商品字段转换；
- `src/providers/playwright/browser-session-manager.ts`：隔离浏览器会话；
- `src/providers/mock-taobao-provider.ts`：测试数据；
- `src/http/create-app.ts`：Remote MCP HTTP 入口。
