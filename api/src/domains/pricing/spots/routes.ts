import express from 'express'
import { requireParentAssigned } from '#crm/assignments/guard.ts'
import {
  cancelAdjustment,
  freezeAll,
  getMetal,
  getSettings,
  listActiveSources,
  listAdjustmentHistory,
  listAdjustments,
  listLocks,
  listSources,
  listSparklines,
  listSpots,
  listTicker,
  metalActivity,
  metalCandles,
  refreshSpots,
  removeAdjustment,
  setAdjustment,
  setMetalSource,
  streamSpots,
  unlockLock,
  updateSettings,
  updateSource,
} from '#pricing/spots/controller.ts'
import { requireEmployee, requireOwner } from '#shared/middleware/authMiddleware.ts'

const lockAssigned = requireParentAssigned('spot_lock')
const router = express.Router()

router.get('/locks', requireEmployee, listLocks)
router.post('/locks/:id/unlock', requireEmployee, lockAssigned, unlockLock)
router.get('/settings', requireEmployee, getSettings)
router.patch('/settings', requireOwner, updateSettings)
router.get('/sources', requireEmployee, listSources)
router.patch('/sources/:id', requireOwner, updateSource)
router.get('/metals/active-sources', requireEmployee, listActiveSources)
router.get('/metals/:metal_id', requireEmployee, getMetal)
router.get('/metals/:metal_id/activity', requireEmployee, metalActivity)
router.get('/metals/:metal_id/candles', metalCandles)
router.patch('/metals/:metal_id/source', requireOwner, setMetalSource)
router.get('/adjustments', requireEmployee, listAdjustments)
router.get('/adjustments/history', requireEmployee, listAdjustmentHistory)
router.patch('/adjustments/:metal_id/:source_id', requireOwner, setAdjustment)
router.delete('/adjustments/:metal_id/:source_id', requireOwner, removeAdjustment)
router.delete('/adjustments/:metal_id', requireOwner, cancelAdjustment)
// Freeze all writes spots.adjustments, which only an owner sets and removes.
router.post('/freeze', requireOwner, freezeAll)
router.post('/refresh', requireEmployee, refreshSpots)
router.get('/ticker', listTicker)
router.get('/sparkline', requireEmployee, listSparklines)
router.get('/stream', streamSpots)
router.get('/', listSpots)

export default router
