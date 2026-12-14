import express from 'express'

import { uploadImage, getUrl, deleteImage, getTestImages } from '#accounts/images/controller.ts'

import { requireImageHeld } from '#crm/assignments/guard.ts'
import { requireUser, requireOwner } from '#shared/middleware/authMiddleware.ts'

const imageHeld = requireImageHeld()

const router = express.Router()

router.post('/', requireUser, uploadImage)
// Ruling 155: every stored image is the owner's to list; an employee reads one
// by id only when it is their upload or hangs off a subject assigned to them.
router.get('/', requireOwner, getTestImages)
router.get('/:id/url', requireUser, imageHeld, getUrl)
router.delete('/:id', requireUser, deleteImage)

export default router
