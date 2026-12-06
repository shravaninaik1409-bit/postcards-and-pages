const express = require('express');
const journeysController = require('../controllers/journeysController');
const memoriesController = require('../controllers/memoriesController');
const { requireAuth } = require('../middleware/authMiddleware');
const { uploadJourneyCover } = require('../middleware/uploadMiddleware');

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

module.exports = router;
