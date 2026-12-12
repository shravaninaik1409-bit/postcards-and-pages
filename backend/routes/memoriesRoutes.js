const express = require('express');
const defaultMemoriesController = require('../controllers/memoriesController');
const { requireAuth } = require('../middleware/authMiddleware');
const { uploadMemoryPhotos: defaultUploadMemoryPhotos } = require('../middleware/uploadMiddleware');

function createMemoriesRouter({
  memoriesController = defaultMemoriesController,
  uploadMemoryPhotos = defaultUploadMemoryPhotos,
} = {}) {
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

  return router;
}

const defaultRouter = createMemoriesRouter();
defaultRouter.createMemoriesRouter = createMemoriesRouter;

module.exports = defaultRouter;
