/**
 * Preloaded into the e2e dev server (node --import) to put test books in the
 * catalogue the server reads. The shipped app has no switch for this.
 */
import { CATALOG_BOOKS } from '../../src/api/catalog.ts';
import { TEST_BOOKS } from '../fixtures/books.ts';

CATALOG_BOOKS.splice(0, CATALOG_BOOKS.length, ...TEST_BOOKS);
