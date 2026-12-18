# new-api 预编译与镜像制作

从交付版的 `new-api/` 编译。二进制内嵌 new-api 管理界面，先构建 `web/dist`，再编译 Go 程序。模型网关镜像在目标服务器上用二进制制作。

## 1. 确认部署服务器架构

在部署服务器上执行 `uname -m`。按结果设置本机交叉编译的目标：

| `uname -m` | Go 架构 | Docker 平台 | 二进制 |
| --- | --- | --- | --- |
| `x86_64` | `amd64` | `linux/amd64` | `build/new-api-amd64` |
| `aarch64` 或 `arm64` | `arm64` | `linux/arm64` | `build/new-api-arm64` |

## 2. 在编译机上生成二进制

安装 Bun 1.4 和 Go 1.26。命令从交付目录 `ai-sec-src` 执行。下面以 `amd64` 为例。部署到 ARM64 时，将第一行的 `amd64` 改成 `arm64`。

**Windows PowerShell**

```powershell
$targetArch = 'amd64'
Set-Location new-api
$version = (Get-Content VERSION -Raw).Trim()
$env:VITE_REACT_APP_VERSION = $version
Push-Location web
try {
  bun install --frozen-lockfile
  if ($LASTEXITCODE -ne 0) { throw 'bun install failed' }
  bun run build
  if ($LASTEXITCODE -ne 0) { throw 'Web build failed' }
} finally {
  Pop-Location
}
$env:GOWORK = 'off'
$env:CGO_ENABLED = '0'
$env:GOOS = 'linux'
$env:GOARCH = $targetArch
New-Item -ItemType Directory -Force build | Out-Null
go build -trimpath -ldflags "-s -w -X github.com/QuantumNous/new-api/common.Version=$version" -o "build/new-api-$targetArch" .
if ($LASTEXITCODE -ne 0) { throw 'Go build failed' }
Get-FileHash "build/new-api-$targetArch" -Algorithm SHA256
```

**Linux / macOS Bash**

```bash
target_arch=amd64
cd new-api
version=$(tr -d '\r\n' < VERSION)
(cd web && bun install --frozen-lockfile && VITE_REACT_APP_VERSION="$version" bun run build) &&
  mkdir -p build &&
  GOWORK=off CGO_ENABLED=0 GOOS=linux GOARCH="$target_arch" \
  go build -trimpath -ldflags "-s -w -X github.com/QuantumNous/new-api/common.Version=$version" \
    -o "build/new-api-$target_arch" .
```

## 3. 上传并在部署服务器制镜像

将步骤 2 的二进制上传到服务器交付目录下的 `new-api/build/`，保留文件名。从服务器上的 `ai-sec-src` 目录执行：

```bash
target_arch=amd64  # ARM64 服务器改为 arm64
image=ai-sec-src-new-api:local
test -s "new-api/build/new-api-$target_arch" &&
  docker build --platform "linux/$target_arch" \
    -f new-api/Dockerfile.hotfix -t "$image" new-api &&
  docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image"
```

镜像架构应与步骤 1 一致。这个 Dockerfile 只安装运行依赖、复制匹配架构的二进制和许可证文件。制镜像需要基础镜像及 Debian 软件包源。目标服务器无法访问这些依赖时，可在另一台具备目标架构构建能力的机器上制镜像，再用 `docker save -o new-api-image.tar "$image"` 导出、到服务器用 `docker load -i new-api-image.tar` 导入。

## 4. 启动交付版

在 `ai-sec-src/.env` 中填写 `NEWAPI_IMAGE=ai-sec-src-new-api:local`，或填已构建、已导入的镜像标签。完成其他必需配置后执行：

```bash
bash docker/start.sh
curl -fsS http://127.0.0.1:3010/api/status
docker compose --env-file .env -f docker/compose.yml ps
```

`start.sh` 会检查本地镜像和 Docker 引擎的架构，只构建 Nest 和 Web。如果使用了自定义 `NEWAPI_PORT`，用实际端口检查网关状态。已部署的客户可以更新镜像标签后，执行 `docker compose --env-file .env -f docker/compose.yml up -d --no-build --wait new-api` 单独更新网关。

## 可选：直接从源码构建镜像

在能够访问 Go、Bun 和系统依赖源的机器上，也可以从 `ai-sec-src` 目录执行以下命令，随后将镜像导入目标服务器或直接启动：

```bash
docker build --platform linux/amd64 \
  -f new-api/Dockerfile -t ai-sec-src-new-api:local new-api
```

ARM64 目标使用 `--platform linux/arm64`。
