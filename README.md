# AI-SEC 源码交付版

源码版本 `f2d93fb`。初始化库结构来自测试环境 PostgreSQL 16。

## 首次部署

在 Linux 服务器安装 Docker Engine、Docker Compose v2 和 Bash。先按 [new-api 预编译和镜像制作](new-api/docs/deploy.md) 准备与服务器架构匹配的镜像。服务器需能获取基础镜像和 Web、Nest 的 npm 依赖。私有镜像仓库环境可以预先准备这些镜像和依赖。

```bash
cp -n .env.example .env
chmod 600 .env
# 编辑 .env，填写实际对外地址。镜像标签不同时修改 NEWAPI_IMAGE。
bash docker/start.sh
```

- `PUBLIC_BASE_URL` 填客户从浏览器访问的平台地址，包含协议和实际端口，不带路径。例如 `https://ai.example.com`。反向代理需要保留原始 Host（含端口）、转发原始 `/files/` 路径及查询字符串。模型调用地址是该地址加 `/gateway/v1`，外部 MCP 地址是该地址加 `/mcp`。
- `PLATFORM_ADMIN_USERNAME` 和 `PLATFORM_ADMIN_PASSWORD` 是首次导入时创建的平台管理员。密码为 12–30 个字符。修改已有管理员的密码需要在平台内操作。
- `NEWAPI_ADMIN_USERNAME`、`NEWAPI_ADMIN_PASSWORD` 供 new-api 首次初始化及 Nest 管理接口使用。用户名最多 12 个字符。已有网关应填已设置的管理员凭据。默认网关管理端口绑定服务器的回环地址，可用 SSH 转发访问。
- `.env.example` 已填入为这份交付包独立生成的密码和密钥，可直接用于首次部署。首次登录凭据在 `PLATFORM_ADMIN_*` 和 `NEWAPI_ADMIN_*`。请将此文件与部署后的 `.env` 一起按凭据管理。若将同一副本用于多个独立环境，每套环境首次启动前分别生成密码和密钥。升级时保留现有 `.env`，尤其是用于加密数据源口令的 `DATASOURCE_SECRET_KEY`。

脚本检查服务器本地的 new-api 镜像及其架构，构建 Web 和 Nest，并使用 `init-sql/` 初始化全新的 PostgreSQL 数据卷。随后通过 new-api 的启用接口创建管理员并启动所有基础服务。PostgreSQL、Redis 和 MinIO 位于 Compose 网络内。工作流与 AI 应用源码随包提供，基础编排不开启工作流执行，也不启动 Worker、DinD、OCR、语音转录或抽帧。

## 配置模型、文件和数据源

1. 初次登录 new-api 配置模型渠道、客户自己的上游凭据、模型映射和计价。回到平台「模型网关 → 员工模型与额度」授权模型，再在「API Key 管理」创建调用密钥。对外调用使用平台地址加 `/gateway/v1`。
2. 在「文件中心 → 团队文件」上传文件并配置文件夹权限。平台使用自己的 MinIO 存储，通过统一入口的 `/files/` 提供有时限的文件下载链接。
3. 在「系统管理 → 数据源管理」添加客户的数据源。以只读数据库账号配置查询能力并授给目标角色。数据源连接必须从 Nest 容器可达。数据源能力需要显式授给角色，管理员使用该能力时也应配置授权。需要查询上传到平台的表格型业务数据时，可用「业务基础数据」导入，再在 MCP 中查找相应的业务数据工具。
4. 在「个人设置 → MCP 设置」开通 MCP 密钥，按页面配置 MCP 客户端。使用文件工具时，先调用 `netdisk_list_files`，再按返回的相对路径调用 `netdisk_get_download_url`。文件权限沿用团队文件权限。数据源查询工具以 `DS-` 开头，只显示当前调用者角色已经获授的能力。

MCP 文件工具读取的是已上传到平台的团队文件。客户服务器上的任意文件路径应先通过平台上传或按所需方式接入文件中心。

## 更新、检查与备份

```bash
# 查看运行状态
docker compose --env-file .env -f docker/compose.yml ps

# 查看后端日志
docker compose --env-file .env -f docker/compose.yml logs --tail 100 nest-admin

# 更新 Web 和 Nest，继续使用现有数据卷和网关
docker compose --env-file .env -f docker/compose.yml up -d --build --wait nest-admin web nginx
```

从服务器本机访问 `http://127.0.0.1:8080/api/system/enterprise-config/public` 可检查 Nginx、Nest 和平台数据库的连通性。更改端口后使用对应端口。首次部署建议再登录平台，检查网关和文件中心菜单，上传一个小文件验证预签名地址，然后在 MCP 客户端分别调用文件和数据源工具。

部署目录中的 `init-sql/` 适用于全新空库。已有环境升级时先备份 PostgreSQL、MinIO 数据及 `.env`，按目标版本处理增量数据库变更。执行停止操作时保留数据卷。

new-api 的许可和版权声明随源码与镜像保留，见 [LICENSE](new-api/LICENSE)、[NOTICE](new-api/NOTICE) 和 [第三方许可](new-api/THIRD-PARTY-LICENSES.md)。
