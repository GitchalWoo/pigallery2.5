import {Config} from '../../../common/config/private/Config';
import {ExtensionListItem} from '../../../common/entities/extension/ExtensionListItem';
import {IdleTimeout} from '../IdleTimeout';

export class ExtensionRepository {
  /** The repository list is a small file: the whole request must finish in this time. */
  public static FETCH_TIMEOUT_MS = 30_000;

  extensionsList: ExtensionListItem[] = [];
  lastUpdate = 0;
  private UPDATE_FREQUENCY_MS = 30 * 1000;

  public async getExtensionList(): Promise<ExtensionListItem[]> {
    if (this.lastUpdate < Date.now() - this.UPDATE_FREQUENCY_MS) {
      await this.fetchList();
    }

    return this.extensionsList;
  }

  private getUrlFromMDLink(text: string) {
    if (!text) {
      return text;
    }
    text = ('' + text).trim();
    /* Match full links and relative paths */
    // source: https://davidwells.io/snippets/regex-match-markdown-links
    const regex = /^\[.*]\(((?:\/|https?:\/\/)[\S./?=#]+)\)$/;

    // a line that is not a markdown link (e.g. a plain url) is kept as it is
    const link = text.match(regex)?.[0].match(/https?:\/\/[\S./?=#]+/);
    if (link) {
      return link[0].slice(0, -1);
    }
    return text;
  }

  public repoMD(text: string): ExtensionListItem[] {
    const lines = text.split('\n');
    lines.forEach(line => line.trim());
    const tableStartLine = lines.findIndex(l => l.startsWith('|     **Name**     |'));
    const tableHeaderLines = 2;
    const table = lines.slice(tableStartLine + tableHeaderLines);
    const extensions: ExtensionListItem[] = [];
    const getUniqueID = (name: string) => {
      let id = name;
      let i = 2;
      while (extensions.findIndex(e => e.id === id) !== -1) {
        id = name + '-' + i;
        ++i;
      }
      return id;
    };
    table.forEach(l => {
      const entries = l.split('|').map((l) => l.trim()).filter(e => !!e);
      if (entries.length == 0) {
        return;
      }

      extensions.push({
        id: getUniqueID(entries[0].toLowerCase().replace(/\s+/g, '-')),
        name: entries[0],
        url: this.getUrlFromMDLink(entries[1]),
        readme: this.getUrlFromMDLink(entries[2]),
        zipUrl: this.getUrlFromMDLink(entries[3])
      });
    });
    return extensions;
  }

  public async fetchList(): Promise<ExtensionListItem[]> {
    const url = Config.Extensions.repositoryUrl;
    const timeout = new IdleTimeout(ExtensionRepository.FETCH_TIMEOUT_MS, `Extension repository ${url}`);
    let res: string;
    try {
      const response = await fetch(url, {signal: timeout.signal});
      if (!response.ok) {
        throw new Error(`Extension repository ${url} answered ${response.status} ${response.statusText}`);
      }
      res = await response.text();
    } finally {
      timeout.clear();
    }
    this.extensionsList = this.repoMD(res);
    this.lastUpdate = new Date().getTime();
    return this.extensionsList;
  }
}
