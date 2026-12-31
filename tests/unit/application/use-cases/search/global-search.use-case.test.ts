import 'reflect-metadata';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GlobalSearchUseCase } from '@shepai/core/application/use-cases/search/global-search.use-case';
import { up as createProjectAndWorkItemIndexes } from '@shepai/core/infrastructure/persistence/sqlite/migrations/067-create-fts5-indexes';
import { up as createPageIndex } from '@shepai/core/infrastructure/persistence/sqlite/migrations/076-create-pages-fts5-index';

describe('GlobalSearchUseCase', () => {
  let db: Database.Database;
  let search: GlobalSearchUseCase;

  beforeEach(async () => {
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE pm_projects (
        id TEXT PRIMARY KEY, name TEXT, slug TEXT, description TEXT,
        identifier_prefix TEXT, deleted_at TEXT
      );
      CREATE TABLE work_items (
        id TEXT PRIMARY KEY, project_id TEXT, title TEXT, description TEXT,
        sequence_id INTEGER, identifier_prefix TEXT, deleted_at TEXT
      );
      CREATE TABLE pages (
        id TEXT PRIMARY KEY, project_id TEXT, title TEXT, content TEXT, deleted_at TEXT
      );
    `);
    await createProjectAndWorkItemIndexes({ name: '067', path: undefined, context: db });
    await createPageIndex({ name: '076', path: undefined, context: db });

    db.exec(`
      INSERT INTO pm_projects VALUES
        ('p1', 'API Gateway', 'gateway', 'Build HTTP services', 'API', NULL),
        ('p2', 'Archived Gateway', 'archived', '', 'OLD', '2026-01-01'),
        ('p3', 'Unrelated', 'other', 'Gateway only', 'OTH', NULL);
      INSERT INTO work_items VALUES
        ('w1', 'p1', 'Fix API-gateway timeout', '', 1, 'API', NULL),
        ('w2', 'p2', 'API Gateway', '', 2, 'OLD', NULL),
        ('w3', 'p1', 'API Gateway', '', 3, 'API', '2026-01-01'),
        ('w4', 'p1', 'API OR Gateway', '', 4, 'API', NULL);
      INSERT INTO pages VALUES
        ('pg1', 'p1', 'API Gateway guide', 'Café setup and C++ examples', NULL),
        ('pg2', 'p2', 'API Gateway', '', NULL),
        ('pg3', 'p1', 'API Gateway', '', '2026-01-01');
    `);
    search = new GlobalSearchUseCase(db);
  });

  afterEach(() => db.close());

  it('searches all three result types with final-term prefix matching and excludes deleted rows', async () => {
    const results = await search.execute('api gate');
    expect(results.map((result) => result.id).sort()).toEqual(['p1', 'pg1', 'w1', 'w4']);
    expect(results.find((result) => result.id === 'w1')).toMatchObject({
      type: 'workItem',
      subtitle: 'API-1',
      url: '/projects/gateway',
    });
  });

  it.each(['API-gate', 'API/gate', 'API:gate', 'API.gate', '"API-gate"'])(
    'treats common punctuation literally instead of as FTS syntax: %s',
    async (query) => {
      expect((await search.execute(query)).map((result) => result.id).sort()).toEqual([
        'p1',
        'pg1',
        'w1',
      ]);
    }
  );

  it('does not interpret typed boolean operators as search syntax', async () => {
    expect((await search.execute('API OR gate')).map((result) => result.id)).toEqual(['w4']);
  });

  it.each(['', '   ', '***', '():"', '🔥'])(
    'returns no matches for non-searchable input: %s',
    async (query) => {
      expect(await search.execute(query)).toEqual([]);
    }
  );

  it.each(['café', 'cafe', 'C++'])(
    'preserves non-ASCII text and punctuation-bearing terms: %s',
    async (query) => {
      expect((await search.execute(query)).map((result) => result.id)).toEqual(['pg1']);
    }
  );

  it('escapes embedded quotes and ignores standalone punctuation', async () => {
    expect((await search.execute('API "" - gate')).map((result) => result.id).sort()).toEqual([
      'p1',
      'pg1',
      'w1',
      'w4',
    ]);
  });

  it('lets unicode61 decide which symbols are searchable', async () => {
    db.exec(`
      INSERT INTO pages VALUES
        ('stop', 'p1', 'Release 🛑', '', NULL),
        ('notes', 'p1', 'Release notes', '', NULL);
    `);

    for (const query of ['🛑', 'Release 🛑', '🛑 rel', 'Release\0🛑']) {
      expect((await search.execute(query)).map((result) => result.id)).toEqual(['stop']);
    }
    expect((await search.execute('rel -')).map((result) => result.id).sort()).toEqual([
      'notes',
      'stop',
    ]);
  });

  it('preserves the per-entity limit', async () => {
    const results = await search.execute('API gate', 1);
    expect(results.map((result) => result.type)).toEqual(['project', 'workItem', 'page']);
  });
});
