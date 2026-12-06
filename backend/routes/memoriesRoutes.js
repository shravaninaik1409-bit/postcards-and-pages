const express = require('express');
const memoriesController = require('../controllers/memoriesController');
const { requireAuth } = require('../middleware/authMiddleware');
const { uploadMemoryPhotos } = require('../middleware/uploadMiddleware');

const router = express.Router();

router.use(requireAuth);

router.get('/', memoriesController.listAllMemories);
router.get('/:id', memoriesController.getMemoryById);
router.put('/:id', memoriesController.updateMemory);
router.delete('/:id', memoriesController.deleteMemory);

router.post(
  '/:id/photos',
  memoriesController.ensureOwnedMemoryForUpload,
  uploadMemoryPhotos,
  memoriesController.uploadMemoryPhotosHandler
);
router.delete('/:id/photos/:photoId', memoriesController.deleteMemoryPhoto);

router.put('/:id/tags', memoriesController.updateMemoryTags);
router.patch('/:id/favourite', memoriesController.updateMemoryFavourite);

module.exports = router;
