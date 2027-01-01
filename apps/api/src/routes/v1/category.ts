import express from 'express';

import { createCategory, deleteCategory, getCategories, updateCategory } from '@controller/category';
import { savedOnce } from '@middleware/request-key';

const router = express.Router();

router.get('/', getCategories);
router.post('/', savedOnce(), createCategory);
router.patch('/:categoryId', updateCategory);
router.delete('/:categoryId', deleteCategory);

export default router;
