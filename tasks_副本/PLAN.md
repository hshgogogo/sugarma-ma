# 飞书项目管理系统实施计划

## Summary
- 可行：以飞书多维表格作为唯一业务持久化数据源，Next.js 全栈作为飞书内网页应用/BFF，飞书应用机器人作为智能体入口。
- 当前目录是空工程；当前 OKR Base 可作为结构参考。已观察到现有 Base 含「项目、任务、周报、成员、仪表盘」等表，任务表已有「所属项目、状态、开始/截止时间、优先级、任务负责人、协作者」等核心字段。
- 采用「按需求重定标准结构」：不照搬模板；保留现有设计思路，建立清晰的项目/OKR/任务/交付物/成员/审计模型。
- 关键约束：飞书多维表格支持查询、字段枚举、记录增删改和高级权限，但单表写入需串行化，且高级权限不适合复杂业务规则完全表达。

## Key Changes
- 飞书自建应用：
  - 启用「网页应用」，将 Next.js 应用配置为桌面端/移动端主页，在飞书工作台内打开。
  - 启用「机器人能力」和「接收消息 v2.0」事件，机器人收到问题后调用系统查询接口并回复文本/卡片。
  - 后端使用 `tenant_access_token` 调用多维表格 API；用户登录后用飞书身份映射到成员表角色。
  - 将应用添加为目标 Base 的协作者，并开启/同步多维表格高级权限。

- 标准数据模型：
  - `成员`：飞书 user_id/open_id、姓名、角色、是否启用。
  - `项目`：项目名、项目总负责人、状态、起止时间、项目说明、PRD/知识库链接。
  - `OKR`：所属项目、Objective、Key Result、负责人、状态、进度。
  - `任务`：所属项目、关联 OKR、父任务、任务名、状态、进度 0-100、优先级、负责人、协作者、对接人、开始/截止时间、参考资料、交付物要求、删除/归档状态。
  - `交付物`：关联任务、提交人、文件/链接、说明、提交时间、验收状态、验收人。
  - `操作日志`：操作者、动作、对象类型、对象 ID、前后摘要、时间。

- 权限规则：
  - `Admin`：查看/编辑所有项目、OKR、任务、成员、权限和配置。
  - `ProjectOwner`：查看负责项目的完整看板；可下达、修改、分配、归档该项目任务；不可编辑项目基础信息和 OKR。
  - `TaskOwner`：查看个人任务及所在项目上下文；只能提交交付物，不能编辑任务字段。
  - 普通成员：查看与自己相关的任务和被授权项目。
  - 所有权限在服务端强制校验；飞书高级权限作为防绕过保护，无法表达的细粒度规则由系统 API 承担。

- Next.js 接口：
  - `GET /api/me`
  - `GET /api/dashboard/personal`
  - `GET /api/projects/:id`
  - `GET /api/admin/tasks`
  - `POST /api/tasks`
  - `PATCH /api/tasks/:id`
  - `POST /api/tasks/:id/deliveries`
  - `DELETE /api/tasks/:id`，首版做软删除/归档并保留审计。
  - `POST /api/feishu/events`
  - `POST /api/agent/query`，供机器人查询项目/任务/OKR 信息。

- 前端页面：
  - 个人看板：近期任务、截止时间、对接人、PRD/知识库资料、交付物入口。
  - 项目看板：项目 OKR、任务列表/分组、负责人、状态、进度。
  - 管理员工作台：全部任务、进度百分比、项目/负责人/状态筛选、批量查看与编辑。
  - 任务详情页：任务上下文、参考资料、交付要求、交付物提交与验收状态。
  - UI 风格采用工作台式密集信息布局，少装饰、强筛选、强状态识别。

## Feishu Integration
- 读取使用字段列表与记录查询接口，写入使用新增/更新/删除记录接口。
- 所有写操作按 `app_token + table_id` 串行执行，避免飞书单表并发写冲突。
- 服务端维护字段名到字段 ID/类型的映射；启动或定时刷新字段结构，字段缺失时给出配置错误。
- 缓存只做性能优化，不作为业务主库；飞书仍是唯一业务数据源。
- 机器人流程：飞书消息事件 → `/api/feishu/events` → 意图解析 → `/api/agent/query` → 查询 Base → 回复飞书消息。

## Test Plan
- 权限矩阵测试：Admin、ProjectOwner、TaskOwner、普通成员分别验证可见数据和可执行动作。
- 飞书集成测试：字段枚举、记录查询、任务创建、任务更新、交付物提交、软删除、审计写入。
- 高级权限测试：直接打开 Base 时，成员只能看到/编辑其角色允许范围。
- 机器人测试：询问“我最近任务”“某项目进度”“某负责人任务”能返回正确结果。
- 异常测试：token 过期、Base 权限不足、字段缺失、飞书限频、写冲突、空交付物、无负责人任务。

## Assumptions
- 用户范围限定为企业内部飞书租户成员。
- 首版进度使用 `任务.进度` 0-100 字段；状态只提供默认进度建议，不作为唯一来源。
- 当前 Base 链接为 `/base/...`，支持高级权限；若后续迁入知识库或文档嵌入 Base，需要重新验证高级权限能力。
- 参考资料：飞书官方多维表格概述、字段、查询、增删改、高级权限、tenant token、消息发送和消息事件文档：
  [Base 概述](https://open.feishu.cn/document/server-docs/docs/bitable-v1/bitable-overview)，
  [列出字段](https://open.feishu.cn/document/server-docs/docs/bitable-v1/app-table-field/list)，
  [查询记录](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/bitable-v1/app-table-record/search)，
  [新增记录](https://open.feishu.cn/document/server-docs/docs/bitable-v1/app-table-record/create)，
  [更新记录](https://open.feishu.cn/document/server-docs/docs/bitable-v1/app-table-record/update)，
  [删除记录](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/bitable-v1/app-table-record/delete)，
  [高级权限](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/bitable-v1/app-role/advanced-permission-guide)，
  [tenant_access_token](https://open.feishu.cn/document/server-docs/authentication-management/access-token/tenant_access_token_internal)，
  [接收消息](https://open.feishu.cn/document/server-docs/im-v1/message/events/receive)，
  [发送消息](https://open.feishu.cn/document/server-docs/im-v1/message/create)。
