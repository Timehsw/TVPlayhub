# TVPlayhub V1.1

自托管影视搜索与播放服务。管理员维护全站数据源和账号。普通用户通过搜索选片、选集播放，并在自己的历史中跨设备续播。

## Docker 启动

在仓库根目录执行。镜像使用本项目的发布 JAR，标签 `tvplayhub:v1.1` 为本地构建标签。

```sh
cp -n .env.example .env
```

极空间 NAS 的内网 IP 为 `192.168.1.26`。为让其他服务器也能访问服务，在 `.env` 中设置以下两项，让 Docker 在宿主机所有 IPv4 接口上发布 `24561` 端口。

```dotenv
PLAYHUB_BIND_IP=0.0.0.0
PLAYHUB_PORT=24561
```

保存后执行以下命令启动服务或更新已有容器的端口映射。

```sh
sudo install -d -m 0700 -o 10001 -g 10001 ./data
docker compose up -d --build
```

任何能连接到 NAS 内网且获准访问 TCP `24561` 端口的服务器，都可以通过 <http://192.168.1.26:24561> 访问服务。首次打开时填写账号、密码和确认密码即可创建管理员。第一个成功提交的人会成为管理员，请先在本机或可信内网完成这一步，再开放公网反代。此后使用已创建的账号登录。把数据目录交给容器用户 UID/GID `10001:10001` 读写，宿主机上可用等效 NAS ACL 授权。自选目录时先创建该目录，再在 `.env` 中设置 `PLAYHUB_HOST_DATA`。挂错一个空目录时会看到初始化页，此时先停服务核对挂载。

## 第一次使用

1. 管理员进入「设置 → 数据源」。全站默认使用东篱。也可给自己的 TVBox 配置起名并验证、保存。
2. 打开「站点管理」查看或测试该源内的站点。地址能够解析、站点实际能播放是两项独立结果。单个上游失败不会证明其他站点都不能播放。
3. 选好数据源后点击「设为全站使用」。大家的下一次搜索使用该源，已经打开的播放器继续当前集。
4. 在「用户管理」创建普通账号，可停用、启用、重置密码。普通用户登录后进入搜索页，通过结果或历史进入播放器。
5. 播放进度随账号保存。原数据源已停用时，从历史按片名在当前源重新搜索。

仅添加自己信任的配置。TVBox 扩展可以包含由服务端运行的 JAR 或脚本。保持镜像默认的非 root 用户，只挂载服务自身的数据目录。

## NAS 迁移与备份

服务以**一个运行实例、一份持久化目录**为单位。账号、密码校验信息、数据源、当前启用源、系统设置、站测和每个账号的历史都随该目录迁移。目录可能包含上游密钥等敏感信息，限制为管理员和容器账户访问，在私有位置保存归档。设置页导出的系统配置用于复用设置，完整迁移使用整个数据目录。

**旧设备**。以下命令以默认目录 `./data` 为例，自定义路径时替换 `-C` 后的目录。停止应用后等待备份完成再迁移，避免同时写入。若只做备份，完成后可 `docker compose start`。

```sh
docker compose stop playhub
install -d -m 0700 ./backups
(umask 077; sudo tar -C ./data -czf - . > "./backups/playhub-$(date +%Y%m%d-%H%M%S).tgz")
```

**目标 NAS**。把归档和本项目复制到 NAS。使用一个新的专用目录，例 `/volume1/docker/playhub/data`，把下方示例文件名替换成实际归档名。

```sh
sudo install -d -m 0700 -o 10001 -g 10001 /volume1/docker/playhub/data
sudo tar -xzf playhub-backup.tgz -C /volume1/docker/playhub/data
```

在 NAS 项目的 `.env` 设置 `PLAYHUB_HOST_DATA=/volume1/docker/playhub/data`，再运行 `docker compose up -d --build`。使用原账号登录，核对当前数据源、停用账号、历史的集数和进度。确认后将域名切换到 NAS。同步工具可传送已完成的归档。不要让两个活动实例同时写一份目录。V1.0 的浏览器历史没有账号归属，升级时不会自动分配给第一个登录者。

## HTTPS 公网反向代理

NAS 部署后的反向代理访问地址为 <https://v.thinkingh.top:8443>。

反向代理运行在另一台内网服务器时，上游填 `http://192.168.1.26:24561`。运行在 NAS 宿主机上时，可填 `http://127.0.0.1:24561`。如果反向代理也是容器，则将两者加入一个专用 Docker 网络，上游填 `http://playhub:18080`。公网访问使用 HTTPS 反代端口 `8443`，`24561` 供内网直连。

1. 将域名解析到公网入口，配置有效的 TLS 证书，在**独立域名根路径**发布站点。
2. 代理覆盖而非透传客户端的转发头，传入真实的 Host、HTTPS scheme 和外部端口。对该受信代理，在 `.env` 设置 `FORWARD_HEADERS_STRATEGY=framework` 并重建容器。完整示例见 [Nginx 配置](docker/nginx.conf.example)。
3. 全站路径一并代理，包含 `/api/`、`/proxy`、静态资源。保留 Cookie、Range、If-Range，不缓存登录响应、用户历史或媒体代理响应。只转发应用端口，数据目录无需任何 Web 文件映射。
4. 手机关闭 Wi-Fi，使用公网域名登录，实际完成搜索、选集、播放、拖动进度。随后换设备打开历史继续播放。

服务支持系统信任的上游 HTTPS 证书。自建片库或 AI 服务使用私有 CA 时，将该 CA 加入容器的 JVM 信任库。

支持同源的应用播放代理和浏览器可达的 HTTPS 媒体。上游直接给出 HTTP、仅局域网可达地址、禁止跨域的清单或已过期的签名时，换用可在浏览器中访问的线路。即使站点在 NAS 上测试为可播放，手机仍需能取得清单及分片。

## 部署记录：极空间 NAS（镜像 v1.0）

2026-12-01 把镜像 `thinkingh/tvplayhub:v1.0` 部署到极空间 NAS，用 `zspace-cli` 创建 Compose 项目。这是 v1.0 的部署，没有账号体系，也没有持久化目录。

| 项目 | 值 |
|---|---|
| Compose 项目名 | `tvplayhub` |
| 目录 | `/nvme11/my/data/Docker/tvplayhub/`，和其他容器同级，文件为 `docker-compose.yml` |
| 容器名 | `tvplayhub` |
| 端口 | 宿主机 `24561` → 容器 `18080`，反向代理上游填这个端口 |
| 反代地址 | <https://v.thinkingh.top:8443> |

```yaml
version: "3.8"
services:
  tvplayhub:
    image: thinkingh/tvplayhub:v1.0
    container_name: tvplayhub
    restart: always
    ports:
      - "24561:18080"
    environment:
      # NAS 直连外网很慢或不通，经局域网代理访问。Java 不读取 http_proxy，需要通过 JAVA_OPTS 传。
      - JAVA_OPTS=-Xms64m -Xmx384m -XX:+UseG1GC -XX:MaxGCPauseMillis=200 -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/opt/playhub/logs/ -Dhttp.proxyHost=192.168.1.73 -Dhttp.proxyPort=7890 -Dhttps.proxyHost=192.168.1.73 -Dhttps.proxyPort=7890 -Dhttp.nonProxyHosts=localhost|127.*|10.*|172.16.*|192.168.*
      - HTTP_PROXY=http://192.168.1.73:7890
      - HTTPS_PROXY=http://192.168.1.73:7890
      - NO_PROXY=localhost,127.0.0.1,192.168.0.0/16,10.0.0.0/8,172.16.0.0/12
```

**更新镜像**：在 NAS 的 Compose 里把 `image` 改成新标签（不要覆盖同名标签，否则 NAS 不会重新拉取），再用 `docker compose rebuild` 重建，等容器显示 `healthy` 后打开反代地址验证。

**代理**：容器出站请求都走局域网内 `192.168.1.73:7890`。那台机器关机，容器就连不上外网，配置、插件 jar 和站点接口都会超时。没有代理时，NAS 访问插件地址会超时约 30 秒，肥猫的插件站点全部加载失败。

**验证（通过反代）**：东篱首页、肥猫首页、搜索「仙逆」、详情、播放均已走通，视频进度能推进。

**已知问题**：肥猫的「金牌｜影视」在 NAS 上连续报「站点插件执行出错」，本机却可播放，内置的站点状态是在本机测的，与 NAS 实际不一致。到「站点」页重新测试可以更新本机浏览器里的结果。

**安全**：反代对公网开放，没有任何访问限制。v1.0 没有登录，任何人都能打开页面，并让 NAS 请求任意网址。

## 从源码构建

需要 JDK 17、Maven 3.9、Node.js 22 或更高版本及 Docker Compose。改动源码后，先重新生成 JAR，再构建镜像。

```sh
(cd frontend && npm ci && npm run build)
mvn clean package
docker compose build
```

本地无 Docker 开发可用 `sh start.sh 18080` 运行已构建的 JAR。Vite 开发服务器在 `frontend` 下通过 `npm run dev` 启动，API 默认转到本机 18080。持续集成使用当前修订的源码重新构建发布包。

灵感与核心逻辑来源：[TVBoxOSC](https://github.com/takagen99/TVBoxOSC)。
