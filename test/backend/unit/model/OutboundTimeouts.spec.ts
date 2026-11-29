import {expect} from 'chai';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {ExtensionManager} from '../../../../src/backend/model/extension/ExtensionManager';
import {ExtensionRepository} from '../../../../src/backend/model/extension/ExtensionRepository';
import {RequestTimeoutError} from '../../../../src/backend/model/IdleTimeout';
import {EmailMessenger} from '../../../../src/backend/model/messenger/EmailMessenger';
import {ProjectPath} from '../../../../src/backend/ProjectPath';
import {Config} from '../../../../src/common/config/private/Config';

const TIMEOUT_MS = 200;

const listen = async (server: net.Server): Promise<number> => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as net.AddressInfo).port;
};

describe('Outbound request timeouts', () => {
  const sockets = new Set<net.Socket>();
  let httpServer: http.Server;
  let silentServer: net.Server;
  let base: string;
  let silentPort: number;
  let root: string;

  const original = {
    download: ExtensionManager.DOWNLOAD_IDLE_TIMEOUT_MS,
    list: ExtensionRepository.FETCH_TIMEOUT_MS,
    greeting: EmailMessenger.GREETING_TIMEOUT_MS,
    folder: ProjectPath.ExtensionFolder,
    repositoryUrl: Config.Extensions.repositoryUrl,
    smtpHost: Config.Messaging.Email.smtp?.host,
    smtpPort: Config.Messaging.Email.smtp?.port,
  };

  before(async () => {
    httpServer = http.createServer((req, res) => {
      if (req.url === '/silent') {
        return; // accepts the request and never answers
      }
      if (req.url === '/stall') {
        res.writeHead(200);
        res.write('PK'); // starts the body, then stops
        return;
      }
      if (req.url === '/slow') {
        // every gap is shorter than the timeout, the whole answer is longer
        res.writeHead(200);
        let sent = 0;
        const timer = setInterval(() => {
          res.write('chunk;');
          if (++sent === 6) {
            clearInterval(timer);
            res.end();
          }
        }, TIMEOUT_MS / 3);
        return;
      }
      res.end('ok');
    });
    // a TCP server that accepts the SMTP connection and never sends its greeting
    silentServer = net.createServer(() => undefined);
    for (const server of [httpServer, silentServer]) {
      server.on('connection', socket => {
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
      });
    }
    base = 'http://127.0.0.1:' + await listen(httpServer);
    silentPort = await listen(silentServer);
  });

  after(async () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    await new Promise(resolve => httpServer.close(resolve));
    await new Promise(resolve => silentServer.close(resolve));
  });

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'pg-timeouts-'));
    ProjectPath.ExtensionFolder = root;
    ExtensionManager.DOWNLOAD_IDLE_TIMEOUT_MS = TIMEOUT_MS;
    ExtensionRepository.FETCH_TIMEOUT_MS = TIMEOUT_MS;
    EmailMessenger.GREETING_TIMEOUT_MS = TIMEOUT_MS;
  });

  afterEach(async () => {
    ExtensionManager.DOWNLOAD_IDLE_TIMEOUT_MS = original.download;
    ExtensionRepository.FETCH_TIMEOUT_MS = original.list;
    EmailMessenger.GREETING_TIMEOUT_MS = original.greeting;
    ProjectPath.ExtensionFolder = original.folder;
    Config.Extensions.repositoryUrl = original.repositoryUrl;
    Config.Messaging.Email.smtp!.host = original.smtpHost!;
    Config.Messaging.Email.smtp!.port = original.smtpPort!;
    await fs.rm(root, {recursive: true, force: true});
  });

  const expectTimeout = async (promise: Promise<unknown>): Promise<Error> => {
    const start = Date.now();
    const error = await promise.then(() => null, (e: Error) => e);
    expect(error, 'the request should fail').to.be.instanceOf(Error);
    expect(Date.now() - start).to.be.within(TIMEOUT_MS - 20, 5000);
    return error as Error;
  };

  const downloadFile = (manager: ExtensionManager, url: string, file: string): Promise<void> =>
    (manager as unknown as { downloadFile(url: string, output: string): Promise<void> }).downloadFile(url, file);

  it('fails the extension list when the repository never answers, and keeps working', async () => {
    Config.Extensions.repositoryUrl = base + '/silent';
    const error = await expectTimeout(new ExtensionRepository().fetchList());
    expect(error).to.be.instanceOf(RequestTimeoutError);
    expect(error.message).to.equal(`Extension repository ${base}/silent sent nothing for ${TIMEOUT_MS / 1000} s`);

    const response = await fetch(base + '/ok');
    expect(await response.text()).to.equal('ok');
  });

  it('fails an extension download that never answers or stalls mid-body', async () => {
    const manager = new ExtensionManager();
    for (const route of ['silent', 'stall']) {
      const error = await expectTimeout(downloadFile(manager, `${base}/${route}`, path.join(root, route + '.zip')));
      expect(error.message, route).to.equal(`Extension download from ${base}/${route} sent nothing for ${TIMEOUT_MS / 1000} s`);
    }
  });

  it('lets a slow but steady extension download finish', async () => {
    const file = path.join(root, 'slow.zip');
    await downloadFile(new ExtensionManager(), base + '/slow', file);
    expect(await fs.readFile(file, 'utf8')).to.equal('chunk;'.repeat(6));
  });

  it('gives up on an SMTP server that never sends its greeting', async () => {
    Config.Messaging.Email.smtp!.host = '127.0.0.1';
    Config.Messaging.Email.smtp!.port = silentPort;
    const error = await expectTimeout(new EmailMessenger().transporter.verify());
    expect(error.message).to.match(/greeting/i);
  });
});
