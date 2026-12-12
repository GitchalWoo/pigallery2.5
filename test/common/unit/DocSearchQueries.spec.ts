import {expect} from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {SearchQueryDTO} from '../../../src/common/entities/SearchQueryDTO';
import {SearchQueryUtils} from '../../../src/common/SearchQueryUtils';

interface DocQuerySnippet {
  source: string;
  json: string;
}

const FENCED_BLOCK = /```([^\n`]*)\n([\s\S]*?)```/g;
const QUERY_ASSIGNMENT = /\bQUERY='(\{[^'\n]*\})'/g;
const MARKED_JSON_BLOCK = /<!--\s*validate-search-query\s*-->\s*```(?:json)?\n([\s\S]*?)```/g;

function extractDocSearchQueries(markdown: string, fileLabel: string): DocQuerySnippet[] {
  const snippets: DocQuerySnippet[] = [];

  for (const block of markdown.matchAll(FENCED_BLOCK)) {
    const body = block[2];
    for (const match of body.matchAll(QUERY_ASSIGNMENT)) {
      snippets.push({source: `${fileLabel} (QUERY=...)`, json: match[1]});
    }
  }

  for (const match of markdown.matchAll(MARKED_JSON_BLOCK)) {
    snippets.push({source: `${fileLabel} (<!-- validate-search-query -->)`, json: match[1].trim()});
  }

  return snippets;
}

function listMarkdownFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return listMarkdownFiles(full);
    }
    return entry.name.endsWith('.md') ? [full] : [];
  });
}

// Keeps documented JSON search queries in docs/**/*.md in sync with SearchQueryTypes
// and SearchQueryParser (prevents drift like invalid enum values or non-midnight timestamps).
describe('DocSearchQueries', () => {
  const docsDir = path.join(__dirname, '../../../docs');

  it('validates every documented JSON search query in docs/**/*.md', () => {
    const files = listMarkdownFiles(docsDir).sort();
    const snippets: DocQuerySnippet[] = [];
    for (const file of files) {
      const rel = path.relative(docsDir, file);
      const md = fs.readFileSync(file, 'utf8');
      snippets.push(...extractDocSearchQueries(md, rel));
    }

    expect(snippets.length, 'expected at least one documented search query in docs/').to.be.greaterThan(0);

    for (const snippet of snippets) {
      let parsed: SearchQueryDTO;
      try {
        parsed = JSON.parse(snippet.json) as SearchQueryDTO;
      } catch (err) {
        throw new Error(`${snippet.source}: invalid JSON: ${(err as Error).message}`, {cause: err});
      }
      expect(SearchQueryUtils.isKnownQuery(parsed), `${snippet.source}: unknown SearchQueryTypes in ${snippet.json}`).to.equal(true);
      SearchQueryUtils.validateSearchQuery(parsed, snippet.source);
    }
  });

  it('rejects unknown SearchQueryTypes and non-roundtrippable queries', () => {
    const invalidType = JSON.parse('{"type":1,"list":[{"type":109,"min":1735689600000}]}') as SearchQueryDTO;
    expect(SearchQueryUtils.isKnownQuery(invalidType)).to.equal(false);

    const nonMidnightDate = JSON.parse('{"type":10,"min":1735689600123}') as SearchQueryDTO;
    expect(() => SearchQueryUtils.validateSearchQuery(nonMidnightDate, 'fixture')).to.throw();
  });
});
