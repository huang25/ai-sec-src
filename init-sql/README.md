# PostgreSQL 初始化

这里的脚本由 `docker/init-postgres.sh` 按新库顺序执行。

| 库 | 顺序 | 内容 |
|---|---|---|
| `nest_admin` | `nest_admin-schema.sql` → `nest_admin-seed.sql` → `nest_admin-admin.sql` | 表结构、序列、索引和约束，基础菜单、角色、字典、网关任务，以及用部署时密码创建的管理员 |
| `newapi` | `newapi-schema.sql` → `newapi-seed.sql` | 网关表结构和基础选项，新账号由网关初始化 API 创建 |

平台初始化保留模型网关、文件中心、基础系统管理、数据源及外部 MCP 所需菜单和权限。工作流和 AI 业务的表仅保留结构。实际文件、用户、密钥、日志、渠道和数据源配置由部署方自行生成或导入。初始化 SQL 以 PostgreSQL 16 为目标。
