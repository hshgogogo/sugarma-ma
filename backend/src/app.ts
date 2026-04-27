import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'

import { mockModeGuard } from './middleware/mockMode.js'
import authRoutes from './routes/auth.js'
import dashboardRoutes from './routes/dashboard.js'
import projectsRoutes from './routes/projects.js'
import tasksRoutes from './routes/tasks.js'
import adminRoutes from './routes/admin.js'
import feishuRoutes from './routes/feishu.js'

dotenv.config()

const app = express()

app.use(cors())
app.use(express.json())
app.use(mockModeGuard())

app.use('/api', authRoutes)
app.use('/api/dashboard', dashboardRoutes)
app.use('/api/projects', projectsRoutes)
app.use('/api/tasks', tasksRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/feishu', feishuRoutes)

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(500).json({ success: false, error: err.message ?? 'Internal server error' })
})

export default app
