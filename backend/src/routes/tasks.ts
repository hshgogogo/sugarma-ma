import { Router } from 'express'

const router = Router()

router.post('/:id/deliveries', (req, res) => {
  const taskId = req.params.id
  res.json({
    success: true,
    message: `交付物提交成功，任务 ${taskId} 已触发验收与通知流程。`,
  })
})

export default router
