import type { RequestHandler } from 'express'

export function mockModeGuard(): RequestHandler {
  return (_req, _res, next) => {
    const mockMode = process.env.MOCK_MODE !== 'false'
    if (!mockMode) {
      // In real mode, routes that require Bitable will be handled differently.
      // Actual mode-switching logic will be implemented in US-005/US-006.
    }
    next()
  }
}
