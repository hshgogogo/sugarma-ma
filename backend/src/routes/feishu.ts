import { Router } from 'express'
import { generateJsSdkConfig } from '../services/feishu.js'
import { getMeetingRoomAvailabilityBoard } from '../services/calendar.js'

const router = Router()

interface JsSdkConfigBody {
  url?: string
}

function isValidScheduleDate(date: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return false
  const [, yearText, monthText, dayText] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  )
}

function booleanQueryParam(value: unknown): boolean {
  if (typeof value !== 'string') return false
  return ['1', 'true', 'yes'].includes(value.trim().toLowerCase())
}

router.post('/jssdk-config', async (req, res) => {
  const { url } = req.body as JsSdkConfigBody

  if (!url) {
    return res.status(400).json({ success: false, error: 'url is required' })
  }

  try {
    const config = await generateJsSdkConfig(url)
    return res.json({ success: true, data: config })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to generate JSSDK config'
    return res.status(500).json({ success: false, error: message })
  }
})

router.get('/meeting-room-schedule', async (req, res) => {
  const date = typeof req.query.date === 'string' ? req.query.date.trim() : ''
  const query = typeof req.query.query === 'string' ? req.query.query : undefined
  const forceRefresh = booleanQueryParam(req.query.forceRefresh)

  if (!isValidScheduleDate(date)) {
    return res.status(400).json({ success: false, error: 'date must use YYYY-MM-DD format' })
  }

  try {
    const board = await getMeetingRoomAvailabilityBoard({ date, query, forceRefresh })
    return res.json({ success: true, data: board })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to query meeting room schedule'
    return res.status(500).json({ success: false, error: message })
  }
})

router.post('/events', (req, res) => {
  if (req.body.challenge) {
    return res.json({ challenge: req.body.challenge })
  }
  res.json({ success: true })
})

export default router
