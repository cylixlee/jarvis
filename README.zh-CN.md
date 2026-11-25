![Jarvis](./docs/banner.png)

[English](./README.md) | 中文

![version](https://img.shields.io/badge/version-0.3.6-blue)
![status](https://img.shields.io/badge/status-early%20days-orange)

一个用你自己的 API Key 跟大模型聊天的浏览器侧边栏。没有账号、没有服务端、没有订阅，Key 和对话都留在你的浏览器里。

## 能做什么

- **只在侧边栏里。** 不在网页里注入任何按钮、气泡或 iframe。
- **自带服务商。** 支持 OpenAI、Anthropic、Google Gemini、DeepSeek、Z.AI、xAI、Groq、Mistral、Moonshot、MiniMax、OpenRouter，也支持任意 OpenAI / Anthropic 兼容端点（Ollama、vLLM、LM Studio、one-api 之类）。模型列表取自服务商自己的 `/models`，取不到的可以手填模型 ID。
- **页面上下文。** 一键附加当前页面（Readability 转 Markdown），或者在页面上选中文字后解释、翻译、改写、总结，提示词可以在设置里改。
- **分支。** 重新生成、编辑早前的消息、从任意位置分出新对话，旧内容不会被覆盖。
- **浏览器操控，默认关闭。** 点一下输入框里的指针按钮，模型就能快照页面、点击、填表、按键、拖拽、开关标签页、截图。工具接口照搬 Chrome DevTools MCP（同名工具、同样的 `uid` 快照模型），但完全在扩展内部实现，不附加调试器。
- **关掉侧栏也不断。** 生成跑在 offscreen document 里，不是 service worker。
- **中英双语**，运行时可切换。

## 安装

需要 Chrome 或 Edge 116+（Manifest V3、侧边栏、offscreen）。

```bash
pnpm install
pnpm build
```

打开 `chrome://extensions`，开启「开发者模式」，点「加载已解压的扩展程序」，选择 `.output/chrome-mv3`。

要发给别人：

```bash
pnpm zip            # .output/jarvis-<version>-chrome.zip
```

## 第一次使用

1. 点工具栏的 Jarvis 图标，或者按 `Alt+Shift+J`。
2. 进 **设置 → 服务商 → 添加服务商**。
3. 选一个内置服务商；如果是自建端点，选 OpenAI 兼容或 Anthropic 兼容。填 Key（兼容端点还要填 Base URL）。扩展会自动请求 `/models`，勾选你要的模型。
4. 回到聊天，在输入框里选模型，发一条消息试试。

## 关于 API Key

Key 以明文存在 `chrome.storage.local` 里。能打开你浏览器配置目录的人就能读到，纯前端 BYOK 扩展绕不开这一点。请保护好系统账户，并给 Key 设置额度。

扩展只会向你配置的服务商发请求，没有遥测、没有远程配置、没有更新检查。

## 浏览器操控

默认关闭，开启入口是输入框里的指针按钮。打开之后模型操作所有标签页都不会再逐条询问，用完记得关掉。

工具集与 Chrome DevTools MCP 对齐：

- `list_pages`、`select_page`、`close_page`、`new_page`、`navigate_page`
- `take_snapshot`（带 `uid` 的类可访问性树）、`click`、`hover`、`fill`、`fill_form`、`type_text`、`press_key`、`drag`
- `evaluate_script`（在页面主世界执行）、`take_screenshot`、`wait_for`

已知限制：

- 输入事件是 DOM 合成事件，`event.isTrusted` 为 `false`。绝大多数站点不受影响，少数风控严格的地方会拒绝。
- `take_screenshot` 只能截当前可见区域，元素截图是从中裁剪的；`fullPage` 不可用。
- 没有实现控制台、网络、设备仿真类工具，也不接管 `alert`/`confirm` 对话框。
- `chrome://` 页面、应用商店、PDF 无法操作。
- `evaluate_script` 受页面自身 CSP 限制，站点禁止 `unsafe-eval` 时会失败。
- 长页面的快照很费 token。操作优先用快照，页面变化后要重新快照。

## 权限

| 权限 | 用途 |
|---|---|
| `sidePanel` | 整个界面。 |
| `storage`、`unlimitedStorage` | 设置、服务商配置、对话和附件。 |
| `offscreen` | 在 service worker 之外跑长时间生成。 |
| `tabs`、`scripting`、`<all_urls>` | 读取页面正文、截图；开启浏览器操控后还用于操作标签页。 |
| `contextMenus` | 右键菜单里的「Open Jarvis」。 |

## 开发

```bash
pnpm dev            # 启动带扩展的 Chrome
pnpm compile        # tsc --noEmit
pnpm build          # 生产构建，输出到 .output/chrome-mv3
pnpm zip
```

设计说明和改代码前必须知道的约定在 [AGENTS.md](./AGENTS.md)。

目录：

```
src/
  entrypoints/
    background.ts      service worker：标签页 API、截图、消息路由
    offscreen/         引擎：Agent 循环、pi-ai 流、写 IndexedDB
    sidepanel/         唯一的 UI
    content.ts         页面工具（快照、点击、填写……）与正文提取
  core/
    agent/             工具定义、页面侧快照与操作
    llm/               服务商注册表、协议、运行引擎
    storage/           IndexedDB 仓储与 chrome.storage 封装
    types.ts           共享数据模型
  ui/                  Markdown、下拉框、确认框
  i18n/                带类型校验的文案表
public/_locales/       manifest 文案
```
