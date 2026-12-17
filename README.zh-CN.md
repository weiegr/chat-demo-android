# chat-demo-android

[English](README.md) | 简体中文

基于 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) 开发的 **Android WebView 应用与静态聊天前端（API demo）**。无需应用后端，应用内页面直接请求配置的 DeepSeek API 服务。

- **应用名称**：`API demo`
- **当前版本**：`3.10.0`
- **Android 包名**：`xyz.app566512.apidemo`
- **系统要求**：Android 8.0+（`minSdkVersion 26`，`targetSdkVersion 34`）
- **签名方式**：免 Gradle 构建，自动使用本地 `~/.android/debug.keystore` 签名，输出 `dist-apk/abyss.apk`

首次使用时，请在应用内 **设置 → API Key → 文本模型API Key** 中填写 DeepSeek API Key。

## 构建 Android APK

准备以下环境：

- **Node.js 22.12+** 与 **pnpm**
- **JDK 11+**（需包含 `javac`、`jar`、`keytool`；未加入 `PATH` 时可设置 `JAVA_HOME`）
- **Android SDK**（需包含 `platforms` 与 `build-tools`，并设置 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT`）

在终端运行：

```sh
pnpm install
pnpm build:apk
```

构建脚本 [scripts/build-apk.mjs](scripts/build-apk.mjs) 不依赖 Gradle，会直接调用 `aapt2`、`javac`、`d8`、`jar`、`zipalign` 与 `apksigner`，将前端 `dist/` 打包进 `assets/web/` 并生成已签名的 `dist-apk/abyss.apk`。

## 网页运行与构建

本项目仍保留完整的 Web 开发与静态 / 单文件打包能力：

```sh
# 启动开发服务器（http://localhost:8090）
pnpm dev

# 生成静态站点产物到 dist/
pnpm build

# 生成脚本/样式/字体全内联的单文件 HTML（dist-single/index.html）
pnpm build:single
```

## 功能与 Android 端增强

### 对话与基础能力

- 多会话、自动标题、重命名与删除；编辑提问、重新生成与切换消息分支。
- 欢迎页支持「快速模式（Flash） / 专家模式（Pro + 自动 OCR + 发送前旁路搜索） / RP 模式（长上下文、支持突破单条 32K 上限与纯文本附件本地内联，并在设置页独立切换 Flash/Pro 模型）」。
- 仅 RP 模式支持自动上下文压缩。在「设置 → 对话设置 → 上下文压缩」调整触发比例（默认 80%，范围 10% 到 95%）。Flash 生成剧情摘要会消耗额外 Token，原聊天记录保留，下一轮思考链可查看压缩前后的占用和摘要。
- 在 RP 模式发送 `/压缩上下文` 可立即整理当前分支的剧情，结果仅显示在本轮可展开的时间线中。「工具 → RP模式」和「上下文压缩」中的「压缩上下文工具」开关同步，关闭后仍可自动压缩。
- 流式回答、深度思考、智能搜索（专家模式和 RP 模式的 Flash、Pro 均走旁路搜索，先搜后答并复用同一套来源引用，可在「设置 → 工具 → RP模式」单独关闭 RP 旁路搜索）、链接阅读与来源引用；支持停止和符合条件的继续生成。
- 快速模式支持文生图和图生图。在 **设置 → API Key → 图片生成模型** 保存提供商的 Key，之后可直接描述图片、上传参考图，或用 `/生成图片 gpt-image-2.6-flare 画一只猫` 指定本轮型号。Android 支持火山方舟、千问（中国内地）、OpenAI 和 Agnes。静态网页支持前三家。
  - 临时试用自定义网关可发送 `/生成图片 https://example.com/v1 model-id 画一只猫`。在 **图片生成模型** 选择提供商后，展开 **高级选项** 可保存该协议的 Base URL、逗号分隔的模型 ID 和独立 Key。把 **连接方式** 切到 **自定义网关**，该提供商的生图请求才会改走保存的地址；切回 **官方接口** 即停用网关，但网关配置和官方 Key 都会保留。可用 `/生成图片 model-id 画一只猫` 指定已保存的模型。启用默认网关后，列表中的第一个 ID 用作兜底型号。未保存的地址按 OpenAI Images 协议请求。自定义网关需要允许应用来源的跨域请求。
- 在快速模式输入 `/`，点 `/时间` 查看设备时间，点 `/余额` 查询当前 API Key 的余额。选择 `/应用功能文档` 后补充问题，例如 `/应用功能文档 怎么关闭液态玻璃？`。
- 在「设置 → 个性化 → 液态玻璃」中可关闭或重新开启液态玻璃效果。
- 在快速模式发送 `/像素画 一只橘猫`，即可在设备上绘制 64×64 像素画。
- 附件上传（纯文本本地解码内联、图片与多种文档/代码格式，Pro 模型自动接入 DeepSeek OCR 识别图片文字）、语音输入（ASR）与回复朗读（TTS，可开启回答完成后自动朗读）；移动端录音时输入框首行显示实时频谱。
- 在「对话设置」中开启「允许上传视频」，即可在快速模式的每条提问中附一段最长 60 秒的视频。每段视频均匀抽取 16 帧，拼成 4 张 2×2 图片发送。原视频可在应用内播放，Android 可在发送时转写视频对白。
- 从快速模式的附件菜单进入 **DeepSeek Live**。语音通话可接续已有文字对话、支持插话打断，通话结束后自动保存在独立会话中。
- 支持按快速 / 专家 / RP 模式分别自定义系统提示词，并可一键恢复默认。
- Markdown、Prism 代码高亮、KaTeX 公式和 Mermaid 图表。
- 把纯排版 LaTeX 块的首行写成 `$$ display-only`，末行写成 `$$`，即可让公式只用于本地展示。首行写成 `$$ display-only: 简短事实` 可让后续对话记住状态或数值。
- 简体中文与英文、浅色与深色主题、位置设置、ZIP 历史导入导出。

### Android 与移动端优化

- **HTTPS 虚拟域名挂载**：WebView 将 `https://appassets.androidplatform.net/` 拦截映射到本地 `assets/web/`，使 `localStorage` 与 IndexedDB 处于标准 HTTPS 同源下稳定持久化。
- **系统级适配**：Edge-to-Edge 状态栏与导航栏安全区适配（`--safe-top` / `--safe-bottom`）、系统深浅色同步、物理/手势返回键优先关闭弹窗与侧栏。
- **原生媒体与权限接入**：移动端输入框「+」面板集成相机拍照、系统相册、文件选择器，授权相册后直接显示最近 10 张照片缩略图快选；语音输入自动申请系统录音权限。
- **导出写入系统下载目录**：导出历史对话 ZIP 时自动拦截 `blob:` 下载并写入手机公共 `Download/` 目录。
- **移动端交互优化**：手势滑动开合侧边栏抽屉；历史对话列表支持长按弹出操作菜单（桌面端保留悬停显示）；支持在底部输入栏编辑历史提问与增删附件；图片支持站内全屏预览；设置弹窗适配移动端卡片分页布局（通用 / 数据管理 / 位置信息 / 系统提示词），API Key 支持掩码查看、编辑与清除。
- **输入法联动**：WebView 高度跟随键盘动画逐帧收缩，输入框、附件面板与键盘收放保持同步；打开抽屉、侧栏或弹窗时不再抢焦点自动唤起键盘，避免键盘与入场动画叠加造成的掉帧。

## 数据存储与备份

- Android 版使用 Android Keystore 管理加密密钥，API Key 的密文保存在应用私有目录并排除在系统备份之外。网页版通过 Web Crypto 加密后存入 IndexedDB。页面不支持加密存储时，API Key 仅在本次页面打开期间有效。
- 应用设置保存在 `localStorage`，会话记录、分支与附件原件保存在 IndexedDB。Android 系统备份和换机迁移会排除 WebView 的 `localStorage`，以防旧版写入过的明文记录一并转移。发送对话、上传附件与使用语音功能时，相应内容会直接提交给配置的 API 服务。
- **卸载与升级提示**：
  - **直接卸载应用** 会连同应用私有沙盒数据一并清空，导致本地历史对话和 API Key 丢失。
  - **同包名、同签名覆盖安装** 升级新版时，历史会话与设置会保留。
  - 卸载或更换设备前，请通过 **设置 → 数据管理 → 导出所有历史对话** 将 ZIP 备份保存至手机 `Download/` 目录。备份包含会话及本地图片和视频原件，格式详见 [历史导入导出](src/services/chat/history/README.md)。
- **删除全部对话**：**设置 → 数据管理 → 删除所有对话** 会在确认后清空全部本地会话、附件原件和未发送草稿，保留 API Key 与应用设置，不影响已上传到 API 服务的文件。

## 开发命令与目录结构

| 命令                | 用途                                  |
| ------------------- | ------------------------------------- |
| `pnpm dev`          | 启动本地开发服务器                    |
| `pnpm build`        | 构建静态站点到 `dist/`                |
| `pnpm build:single` | 构建单文件产物到 `dist-single/`       |
| `pnpm build:apk`    | 构建并签名 Android APK 到 `dist-apk/` |
| `pnpm type`         | TypeScript 类型检查                   |
| `pnpm lint`         | oxlint 检查                           |
| `pnpm format`       | oxfmt 格式化                          |

[rspack.config.ts](rspack.config.ts) 默认连接 `https://api.deepseek.com`，可通过 `createConfig({ apiOrigin, devServer, singleFile })` 自定义 API 地址与代理配置。聊天默认使用 `deepseek-flash`，通过 Anthropic 兼容 Messages / Files API 通信，语音使用 ASR / TTS 接口。

```text
android/               AndroidManifest.xml、MainActivity.java 与图标/主题资源
scripts/
  build-apk.mjs        免 Gradle Android APK 构建与签名脚本
  inline-dist.mjs      单文件 HTML 内联脚本
src/
  app/                 应用布局、主题联动、视口与全局样式
  components/          聊天输入、消息列表、搜索引用、Markdown、设置与侧边栏组件
  i18n/                中英文文案
  services/
    api/               API 请求、SSE 与协议类型
    chat/              会话、分支树、IndexedDB/内存存储与 ZIP 导入导出
    markdown/          Markdown 解析、代码高亮、公式与 Mermaid 图表
    speech/            录音编码与流式 PCM 朗读
  utils/               通用工具
```

## 许可证

[MIT](LICENSE)，衍生自 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)。构建会将 `LICENSE` 与 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 一并复制到 `dist/`。分发时请全部保留。

液态玻璃渲染引擎、设置页返回按钮、搜索框、深度思考与智能／旁路搜索开关、会话多选框、设置开关、上下文压缩与字体缩放滑块和模式切换器改编自 [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass)（MIT，Copyright (c) 2026 Bilal Abdullah Gürşen）。完整许可见[第三方声明](THIRD_PARTY_NOTICES.md)。其他依赖遵循各自的许可证。
