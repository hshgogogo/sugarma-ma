import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// Mock Data Storage (in-memory for local dev)
let tasks = [
  {
    id: "task-1",
    projectId: "proj-1",
    title: "设计飞书风格的组件库与看板",
    status: "doing",
    progress: 40,
    assigneeId: "user-1",
    dueDate: "2024-05-15",
    priority: "high"
  },
  {
    id: "task-2",
    projectId: "proj-1",
    title: "实现前后端联调测试",
    status: "todo",
    progress: 0,
    assigneeId: "user-1",
    dueDate: "2024-05-20",
    priority: "medium"
  }
];

// US-002: GET /api/me
app.get('/api/me', (req, res) => {
  // 配合双模式：这里可以是 mock，也可以调真实飞书 SSO
  res.json({ id: "user-1", name: "测试用户", role: "Admin" });
});

// US-003: GET /api/dashboard/personal
app.get('/api/dashboard/personal', (req, res) => {
  res.json({ tasks: tasks.filter(t => t.assigneeId === "user-1") });
});

// US-004: GET /api/projects/:id
app.get('/api/projects/:id', (req, res) => {
  res.json({ 
    project: { id: req.params.id, name: "演示项目" },
    tasks: tasks.filter(t => t.projectId === req.params.id) 
  });
});

// US-005: GET /api/admin/tasks
app.get('/api/admin/tasks', (req, res) => {
  res.json({ tasks });
});

// US-003: POST /api/tasks/:id/deliveries
app.post('/api/tasks/:id/deliveries', (req, res) => {
  res.json({ success: true, message: "交付物提交成功，已触发验收与通知流程。" });
});

// US-006: POST /api/feishu/events
app.post('/api/feishu/events', (req, res) => {
  // 飞书机器人事件校验
  if (req.body.challenge) {
    return res.json({ challenge: req.body.challenge });
  }
  res.json({ success: true });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`Backend API Server is running on http://localhost:${PORT}`);
});
