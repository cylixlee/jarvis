# Jarvis

完全属于你的 BYOK AI 侧边栏。没有账号、没有后端、没有订阅——你的 Key、你的会话、你的浏览器。

> English README: [README.md](./README.md)

## 功能

- **只有侧边栏。** Jarvis 常驻浏览器侧边面板，从不在网页里注入任何 UI。
- **自带 Key（BYOK）。** 支持 OpenAI、Anthropic、DeepSeek、Z.AI、OpenRouter，以及任意 OpenAI / Anthropic 兼容端点（Ollama、vLLM、LM Studio、one-api…）。
- **页面上下文。** 一键把当前页面（Readability → Markdown）作为上下文，chip 可随时移除，可按站点禁用。
- **选区动作。** 在页面上选中文字后，在侧栏里解释 / 翻译 / 改写 / 总结，模板可自定义。
- **浏览器操控（可选）。** 打开输入框里的指针按钮后，Jarvis 用与 Chrome DevTools MCP 相同的工具接口和 uid 快照模型操控标签页——完全在扩展内实现（不附加调试器）：点击、输入、填表、拖拽、导航、截图。默认关闭；一旦打开，后续操作不再逐条询问。
- **流式不中断。** 请求跑在 offscreen document 里，关闭侧栏不会打断回复。
- **历史只在本机。** 会话、消息、图片都存在浏览器 profile 的 IndexedDB 中。
- **分支。** 重新生成、编辑早前消息、从任意消息分出新的对话分支。
- **一开始就做国际化。** 英文 / 简体中文，运行时切换。

## 安装

需要 Chrome / Edge 116+（Manifest V3，`sidePanel`、`offscreen`）。

```bash
pnpm install
pnpm build          # → .output/chrome-mv3
```

打开 `chrome://extensions`，开启「开发者模式」，选择「加载已解压的扩展程序」，指向 `.output/chrome-mv3`。

需要分发给别人时：

```bash
pnpm zip            # → .output/jarvis-<version>-chrome.zip
```

## 首次使用

1. 点击工具栏上的 Jarvis 图标（或按 `Alt+Shift+J`）打开侧栏。
2. 进入 **设置 → 服务商 → 添加服务商**。
3. 选择类型：
   - 内置服务商（OpenAI / Anthropic / DeepSeek / Z.AI / OpenRouter）：填入 Key，拉取模型列表，勾选需要的模型。
   - OpenAI 兼容 / Anthropic 兼容：填入 Base URL 和 Key，拉取模型列表，或手动添加模型 ID。
4. 回到对话，在输入框下方选择模型，发送消息。

## 权限说明

| 权限 | 用途 |
|---|---|
| `sidePanel` | 承载全部 UI。 |
| `storage`、`unlimitedStorage` | 设置、服务商配置、会话历史。 |
| `offscreen` | 让流式请求脱离 service worker 生命周期。 |
| `tabs`、`scripting`、`<all_urls>` | 在你主动附加页面时读取正文、截取页面截图；开启浏览器操控后用于点击、输入和导航。 |
| `contextMenus` | 右键菜单「Open Jarvis」。 |

除了**你自己配置的服务商**，Jarvis 不会向任何地方发请求。没有遥测，没有远程配置。

> **关于 Key：** API Key 以明文保存在 `chrome.storage.local`。任何能访问你的浏览器 profile 的人都能读到。这是 BYOK 浏览器扩展的固有性质，请保护好你的 profile。

## 开发

```bash
pnpm dev            # 启动带扩展的 Chrome
pnpm compile        # tsc --noEmit
pnpm build
```

架构与设计决策见 [docs/architecture.md](./docs/architecture.md)。

目录结构：

```
src/
  entrypoints/
    background.ts        # 只做生命周期：offscreen、侧栏行为、截图
    offscreen/           # 引擎：持有 pi-ai 流，写 IndexedDB
    sidepanel/           # 唯一的 UI
    content.ts           # 被动：上报选区、按需抽取页面正文
  core/                  # 与框架无关的逻辑（存储、协议、服务商注册、引擎）
  ui/                    # 共享 Solid 组件（流式 Markdown、代码高亮）
  i18n/                  # 带类型校验的文案
public/_locales/         # 仅 manifest 字符串
```
