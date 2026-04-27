import type { Task, User, Member, Project, OKR, Delivery } from '../types/index.js'

export const mockUser: User = {
  id: 'u1',
  name: '陈思远',
  role: 'Admin',
}

export let members: Member[] = [
  { id: 'u1', name: '陈思远', avatar: '陈', role: 'Admin', department: '战略部' },
  { id: 'u2', name: '李明哲', avatar: '李', role: 'ProjectOwner', department: '产品部' },
  { id: 'u3', name: '王雪', avatar: '王', role: 'ProjectOwner', department: '技术部' },
  { id: 'u4', name: '赵子轩', avatar: '赵', role: 'TaskOwner', department: '技术部' },
  { id: 'u5', name: '孙佳怡', avatar: '孙', role: 'TaskOwner', department: '设计部' },
  { id: 'u6', name: '周浩然', avatar: '周', role: 'TaskOwner', department: '技术部' },
  { id: 'u7', name: '吴雨涵', avatar: '吴', role: 'TaskOwner', department: '运营部' },
]

export const memberMap = Object.fromEntries(members.map((m) => [m.id, m]))

export let projects: Project[] = [
  {
    id: 'p1',
    code: 'OKR-2025Q2-A',
    name: '飞书工作台 2.0 升级',
    ownerId: 'u2',
    status: 'active',
    startDate: '2025-04-01',
    endDate: '2025-06-30',
    description: '全面升级飞书工作台体验，提升日活与留存',
  },
  {
    id: 'p2',
    code: 'OKR-2025Q2-B',
    name: '智能机器人能力建设',
    ownerId: 'u3',
    status: 'active',
    startDate: '2025-04-15',
    endDate: '2025-07-15',
    description: '搭建企业级 AI 助理，覆盖任务查询、日报汇总场景',
  },
  {
    id: 'p3',
    code: 'OKR-2025Q2-C',
    name: '多维表格性能优化',
    ownerId: 'u3',
    status: 'active',
    startDate: '2025-03-20',
    endDate: '2025-05-30',
    description: '百万行多维表格读写性能优化',
  },
  {
    id: 'p4',
    code: 'OKR-2025Q1-D',
    name: '权限治理体系',
    ownerId: 'u2',
    status: 'paused',
    startDate: '2025-01-10',
    endDate: '2025-04-10',
    description: '细粒度应用层权限治理',
  },
]

export const projectMap = Object.fromEntries(projects.map((p) => [p.id, p]))

export let okrs: OKR[] = [
  {
    id: 'o1',
    projectId: 'p1',
    quarter: '2025 Q2',
    objective: '成为团队最爱用的协作工作台',
    keyResults: [
      { id: 'kr1', text: '工作台 DAU 提升 40%', progress: 62 },
      { id: 'kr2', text: '首屏加载 < 800ms', progress: 80 },
      { id: 'kr3', text: '用户 NPS ≥ 55', progress: 45 },
    ],
  },
  {
    id: 'o2',
    projectId: 'p2',
    quarter: '2025 Q2',
    objective: '让 AI 助理覆盖 80% 高频办公场景',
    keyResults: [
      { id: 'kr4', text: '支持任务/项目/日程 3 类查询', progress: 70 },
      { id: 'kr5', text: '回答准确率 ≥ 92%', progress: 55 },
      { id: 'kr6', text: '平均响应 < 3s', progress: 85 },
    ],
  },
  {
    id: 'o3',
    projectId: 'p3',
    quarter: '2025 Q2',
    objective: '百万行表格丝滑流畅',
    keyResults: [
      { id: 'kr7', text: '滚动 FPS ≥ 55', progress: 90 },
      { id: 'kr8', text: '写入冲突率 < 0.1%', progress: 75 },
    ],
  },
]

const today = new Date()
const d = (offset: number) => {
  const x = new Date(today)
  x.setDate(x.getDate() + offset)
  return x.toISOString().slice(0, 10)
}

export let tasks: Task[] = [
  {
    id: 't1',
    projectId: 'p1',
    okrId: 'o1',
    title: '首页瀑布流卡片重构（移动端 + Web）',
    assigneeId: 'u4',
    contactId: 'u2',
    status: 'doing',
    progress: 65,
    priority: 'P0',
    dueDate: d(3),
    prdLink: 'https://example.feishu.cn/wiki/prd-001',
    kbLink: 'https://example.feishu.cn/wiki/kb-001',
    deliveries: [
      {
        id: 'dl1',
        taskId: 't1',
        submitterId: 'u4',
        url: 'https://example.feishu.cn/file/abc',
        note: 'v0.3 设计稿评审版',
        submittedAt: d(-2),
        accepted: false,
      },
    ],
  },
  {
    id: 't2',
    projectId: 'p1',
    okrId: 'o1',
    title: '工作台首屏性能优化（CDN + 关键路径）',
    assigneeId: 'u6',
    contactId: 'u2',
    status: 'doing',
    progress: 40,
    priority: 'P0',
    dueDate: d(7),
    prdLink: 'https://example.feishu.cn/wiki/prd-002',
    deliveries: [],
  },
  {
    id: 't3',
    projectId: 'p1',
    okrId: 'o1',
    title: '新版工作台视觉规范',
    assigneeId: 'u5',
    contactId: 'u2',
    status: 'done',
    progress: 100,
    priority: 'P1',
    dueDate: d(-5),
    deliveries: [
      {
        id: 'dl2',
        taskId: 't3',
        submitterId: 'u5',
        url: 'https://example.feishu.cn/file/spec',
        note: '终稿 v1.0',
        submittedAt: d(-6),
        accepted: true,
      },
    ],
  },
  {
    id: 't4',
    projectId: 'p2',
    okrId: 'o2',
    title: '机器人事件订阅与签名校验',
    assigneeId: 'u4',
    contactId: 'u3',
    status: 'doing',
    progress: 80,
    priority: 'P0',
    dueDate: d(2),
    prdLink: 'https://example.feishu.cn/wiki/prd-003',
    deliveries: [],
  },
  {
    id: 't5',
    projectId: 'p2',
    okrId: 'o2',
    title: '意图识别模型微调（任务/项目/日程）',
    assigneeId: 'u6',
    contactId: 'u3',
    status: 'blocked',
    progress: 30,
    priority: 'P1',
    dueDate: d(5),
    deliveries: [],
  },
  {
    id: 't6',
    projectId: 'p2',
    okrId: 'o2',
    title: '回复卡片模板设计',
    assigneeId: 'u5',
    contactId: 'u3',
    status: 'todo',
    progress: 0,
    priority: 'P2',
    dueDate: d(10),
    deliveries: [],
  },
  {
    id: 't7',
    projectId: 'p3',
    okrId: 'o3',
    title: '虚拟滚动核心算法',
    assigneeId: 'u6',
    contactId: 'u3',
    status: 'done',
    progress: 100,
    priority: 'P0',
    dueDate: d(-3),
    deliveries: [],
  },
  {
    id: 't8',
    projectId: 'p3',
    okrId: 'o3',
    title: '写入串行化队列设计与压测',
    assigneeId: 'u4',
    contactId: 'u3',
    status: 'doing',
    progress: 55,
    priority: 'P0',
    dueDate: d(-1),
    deliveries: [],
  },
  {
    id: 't9',
    projectId: 'p3',
    title: '多维表格 OpenAPI 限流监控',
    assigneeId: 'u7',
    contactId: 'u3',
    status: 'todo',
    progress: 0,
    priority: 'P1',
    dueDate: d(14),
    deliveries: [],
  },
  {
    id: 't10',
    projectId: 'p1',
    title: '运营 Banner 后台配置流程',
    assigneeId: 'u7',
    contactId: 'u2',
    status: 'doing',
    progress: 25,
    priority: 'P2',
    dueDate: d(8),
    deliveries: [],
  },
]

export function isOverdue(dueDate: string, status: string): boolean {
  if (status === 'done') return false
  return new Date(dueDate) < new Date(new Date().toISOString().slice(0, 10))
}

let idCounter = 100
export function nextId(prefix: string): string {
  idCounter += 1
  return `${prefix}${idCounter}`
}

export function findTask(id: string): Task | undefined {
  return tasks.find((t) => t.id === id)
}

export function addTask(task: Task): Task {
  tasks = [...tasks, task]
  return task
}

export function updateTask(id: string, updates: Partial<Task>): Task | null {
  const idx = tasks.findIndex((t) => t.id === id)
  if (idx === -1) return null
  tasks = tasks.map((t) => (t.id === id ? { ...t, ...updates } : t))
  return tasks.find((t) => t.id === id)!
}

export function deleteTask(id: string): boolean {
  const len = tasks.length
  tasks = tasks.filter((t) => t.id !== id)
  return tasks.length < len
}

export function addDelivery(taskId: string, delivery: Delivery): Task | null {
  const task = tasks.find((t) => t.id === taskId)
  if (!task) return null
  tasks = tasks.map((t) =>
    t.id === taskId ? { ...t, deliveries: [...t.deliveries, delivery] } : t,
  )
  return tasks.find((t) => t.id === taskId)!
}

export function findProject(id: string): Project | undefined {
  return projects.find((p) => p.id === id)
}

export function updateProject(id: string, updates: Partial<Project>): Project | null {
  const idx = projects.findIndex((p) => p.id === id)
  if (idx === -1) return null
  projects = projects.map((p) => (p.id === id ? { ...p, ...updates } : p))
  return projects.find((p) => p.id === id)!
}
