# PRD: Backend Integration and Feishu UI Beautification

## Introduction

在现有前端页面的基础上，实现项目管理系统的独立后端服务，完成真实数据和 Mock 数据的双模式前后端联调。同时，全面引入飞书设计系统（Semi UI），通过重构任务卡片、项目卡片及新增甘特图视图，使整体应用达到纯正的飞书视觉和交互体验。

## Goals

- 搭建独立的 Node.js 后端服务，承接所有涉及多维表格读写的核心 API。
- 全面引入 Semi UI，对现有前端组件进行样式重构。
- 实现复杂视图（任务卡片、项目看板卡片、甘特图视图）。
- 完成前后端双模式（Mock 闭环 + 真实飞书 Bitable 读写）的联调测试。
- 暂缓飞书机器人的对接，专注核心业务系统稳定。

## User Stories

### US-001: 搭建 Node.js 独立后端框架
**描述：** 作为开发者，我需要一个独立的后端服务框架，以便后续编写隔离的 API 逻辑和处理多维表格交互。

**Acceptance Criteria：**
- [ ] 在 `backend` 目录搭建 Node.js + Express/FastAPI 基础服务。
- [ ] 按照 `requirement.md` 定义的核心接口完成路由结构建立。
- [ ] 支持通过环境变量切换 `MOCK_MODE`。
- [ ] Typecheck/lint 通过。

### US-002: 引入 Semi UI 重构基础页面样式
**描述：** 作为用户，我希望应用的整体观感和飞书一致，以便我在飞书工作台使用时没有割裂感。

**Acceptance Criteria：**
- [ ] 在项目中安装并全局配置 `@douyinfe/semi-ui`，移除或妥善兼容原有的 Tailwind/Radix 样式。
- [ ] 使用 Semi UI 的导航、布局、表单、按钮等重构现有页面的基础结构。
- [ ] Typecheck/lint 通过。
- [ ] **[仅 UI stories]** 使用 agent-browser 在浏览器中验证重构后的整体页面观感符合飞书规范。

### US-003: 开发飞书风格卡片与甘特图视图
**描述：** 作为项目负责人，我希望通过直观的卡片和甘特图来管理任务和把控进度。

**Acceptance Criteria：**
- [ ] 封装基于 Semi UI 的“任务卡片”和“项目卡片”组件，包含优先级、负责人头像、状态标签等飞书经典元素。
- [ ] 引入或开发甘特图组件，展示任务的开始时间、截止时间与当前进度。
- [ ] 将这些组件集成到“个人看板”与“项目看板”页面中。
- [ ] Typecheck/lint 通过。
- [ ] **[仅 UI stories]** 使用 agent-browser 在浏览器中验证卡片和甘特图的渲染与交互。

### US-004: 前后端 Mock 联调
**描述：** 作为测试人员，我希望在不连接外部飞书接口时，能够完整测试系统所有的交互主干流程。

**Acceptance Criteria：**
- [ ] 后端完成所有 API 的 Mock 数据响应（使用内存存储模拟数据库增删改查）。
- [ ] 前端去除原有的静态 mock 文件，通过 HTTP 完整接入后端 API (配置 Vite proxy 解决跨域)。
- [ ] 完成个人看板查看、任务交付提交、项目任务管理等主干流程的端到端测试。
- [ ] Typecheck/lint 通过。
- [ ] **[仅 UI stories]** 使用 agent-browser 在浏览器中验证前端操作可正确改变后端数据流并重新渲染。

### US-005: 真实飞书 Bitable 读写联调
**描述：** 作为最终用户，我希望系统能在真实环境中准确同步数据到我的多维表格。

**Acceptance Criteria：**
- [ ] 后端使用飞书 Open API SDK 接入真实的 `tenant_access_token` 获取与鉴权机制。
- [ ] 完成针对真实 Bitable 表（任务表、项目表等）的读写接口替换。
- [ ] 冒烟测试通过：在前端页面修改一个任务状态，能在真实的飞书多维表格中即刻看到对应变更。
- [ ] Typecheck/lint 通过。

## Functional Requirements

- FR-1: 后端必须独立于当前的 Vite 前端工程运行，两者通过 CORS 或 proxy 进行 API 通信。
- FR-2: 必须全面采用 `@douyinfe/semi-ui` 作为主要的 UI 组件库进行美化。
- FR-3: 后端需内置针对单张飞书多维表格写操作的串行处理或重试队列机制。
- FR-4: 系统必须能够在 `.env` 中配置一键切换全 Mock 模式或真实飞书模式。

## Non-Goals（超出范围）

- 本次迭代**不包含**飞书机器人的事件接收和自然语言交互查询。
- 不涉及基于 WebSockets 的多人实时协作光标同步等极复杂功能。

## Design Considerations

- 全面参考飞书官方设计规范（Semi Design）。
- 卡片应支持 Hover 态浮层、骨架屏加载（Skeleton）以优化弱网体验。
- 甘特图需要支持横向平滑滚动，并且与时间轴精准对齐。

## Technical Considerations

- 由原有 UI（shadcn/tailwind）向 Semi UI 迁移可能存在 CSS 样式冲突，建议清理冲突或局部降级。
- Bitable 真实读写需要注意 API 的 Rate Limit，建议在后端做适当的失败重试或排队策略。

## Success Metrics

- UI 改造完成：页面具备浓厚的飞书特征组件，剔除不协调的旧版 UI。
- 联调通过率：100% 打通独立前后端分离模式下的所有核心 CRUD 接口。
- 真实环境无缝对接：使用真实的 App ID / Secret 能顺畅完成多维表格写入冒烟测试。

## Open Questions

- 是否需要同时保留原有的 Tailwind 样式体系，还是彻底替换为纯 Semi UI？（建议全面替换或仅保留 Tailwind 的 utility class 用作快速布局）。
- 真实多维表格读写时，如果存在由于权限或锁导致的写入失败，前端应如何展现具体的报错反馈并引导重试？
