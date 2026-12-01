# TVPlayhub v1.1 本地黑盒验收

从项目根目录运行。依赖 Docker、Python 3.9+、ffmpeg（libx264/AAC）、openssl 和已构建的 `tvplayhub:v1.1`。

```bash
# 账号、权限、切源、站点探测、HTTPS、同卷重建、停机复制到新卷。
python3 qa/run_e2e.py

# 使用浏览器已信任的 localhost 证书做完整 HTTPS 浏览器验收。
python3 qa/run_e2e.py --browser --tls-cert /path/localhost.crt --tls-key /path/localhost.key

# 无本机受信任证书时，API 仍验证 HTTPS，真实浏览器走单独的 loopback HTTP 入口。
python3 qa/run_e2e.py --browser-http
```

每次运行生成两个随机命名的 Docker 卷、一个网络、临时证书和两集 32 秒的 HLS 视频。应用与反向代理仅绑定随机 loopback 端口，fixture 在 Docker 网络内提供 TVBox 接口。A、B 片库故意共用站点 key 和影片 ID，通过不同片名验证切换结果。A 供服务器站测，B 提供经过测试 HTTPS 域名访问的媒体。结束、失败或收到 SIGTERM 后，脚本清理并检查本轮 Docker 资源。

浏览器模式打印本轮 `browser.json` 的临时路径，文件内含本地测试账号凭据。使用能访问该临时文件的 Windows 路径，例如 `//wsl.localhost/Ubuntu/tmp/tvplayhub-e2e-…/browser.json`。先运行 `ego-browser skill`。在该任务的 Ego 脚本中导入 `qa/browser.mjs`，依次执行：

```js
const qa = await import('file://wsl.localhost/Ubuntu/home/<user>/<project>/qa/browser.mjs');
await qa.open('<browser.json 的绝对路径>');
// 观察实际登录页，记录任务空间 ID。下一轮脚本重新 import。
await qa.exercise('<browser.json 的绝对路径>', /* 上一步的数字空间 ID */);
// 完成后，单独一轮执行 await (await taskSpace(ID)).finish({keep:[]})。
```

默认生成的 localhost 测试证书只供本轮 Python 客户端验证。浏览器如需受信任的现有 localhost 证书，可添加 `--tls-cert /path/localhost.crt --tls-key /path/localhost.key`。脚本不修改系统证书库。`browser-proof.json` 由浏览器脚本在实际媒体解码、播放至目标时间且历史落盘后生成。控制台打印证据，随后临时目录清除。
