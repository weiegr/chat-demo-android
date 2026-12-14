# 安卓版计费回归测试

在已安装项目依赖的安卓仓库根目录运行。计费单测不需要浏览器。

```sh
pnpm run test:billing
```

界面测试使用独立的 Playwright 依赖和本机 Chrome。首次运行先安装测试依赖。使用其他 Chromium 浏览器时，可将环境变量 `CHROME_PATH` 设为浏览器可执行文件的绝对路径。

```sh
pnpm --dir checks install --frozen-lockfile
pnpm run test:billing:ui
```

默认正式版构建需取消设置 `BETA` 和 `SINGLE_FILE`。界面测试会重新构建网页，依次运行中文、英文和洛杉矶时区场景。测试使用隔离的浏览器上下文和模拟响应，不需要 API 密钥。截图保存在 `tmp/billing-ui/`。

要对已有的构建单独复跑界面场景，可运行以下命令。

```sh
node checks/ui.mjs dist tmp/billing-ui/zh
node checks/ui.mjs dist tmp/billing-ui/en --en
node checks/ui.mjs dist tmp/billing-ui/time --time
node checks/ui.mjs dist tmp/edit-fast --edit-reply
node checks/ui.mjs dist tmp/edit-expert --edit-reply --expert
node checks/ui.mjs dist tmp/edit-rp --edit-reply --rp
```
