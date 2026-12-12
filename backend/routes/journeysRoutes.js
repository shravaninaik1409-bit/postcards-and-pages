const express = require('express');
const defaultJourneysController = require('../controllers/journeysController');
const defaultMemoriesController = require('../controllers/memoriesController');
const { requireAuth } = require('../middleware/authMiddleware');
const { uploadJourneyCover: defaultUploadJourneyCover } = require('../middleware/uploadMiddleware');

function createJourneysRouter({
  journeysController = defaultJourneysController,
  memoriesController = defaultMemoriesController,
  uploadJourneyCover = defaultUploadJourneyCover,
} = {}) {
  const router = express.Router();

  router.use(requireAuth);

  router.get('/', journeysController.listJourneys);
  router.post('/', journeysController.createJourney);
  router.get('/:id', journeysController.getJourneyById);
  router.get('/:journeyId/memories', memoriesController.listJourneyMemories);
  router.post('/:journeyId/memories', memoriesController.createMemory);
  router.put('/:id', journeysController.updateJourney);
  router.patch('/:id/favourite', journeysController.updateJourneyFavourite);
  router.post(
    '/:id/cover',
    journeysController.ensureOwnedJourneyForUpload,
    uploadJourneyCover,
    journeysController.uploadJourneyCover
  );
  router.delete('/:id', journeysController.deleteJourney);

  return router;
}

const defaultRouter = createJourneysRouter();
defaultRouter.createJourneysRouter = createJourneysRouter;

module.exports = defaultRouter;
