import {IExtensionDB} from './IExtension';
import {SQLConnection} from '../database/SQLConnection';
import {DataSource} from 'typeorm';
import {ILogger} from '../../Logger';

export class ExtensionDB implements IExtensionDB {

  constructor(private readonly extLogger: ILogger) {
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- entity classes, typed as TypeORM's `entities` option takes them (extension API)
  _getAllTables(): Function[] {
    return SQLConnection.getEntries();
  }

  getSQLConnection(): Promise<DataSource> {
    return SQLConnection.getConnection();
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- entity classes, typed as TypeORM's `entities` option takes them (extension API)
  async setExtensionTables(tables: Function[]): Promise<void> {
    this.extLogger.debug('Adding ' + tables?.length + ' extension tables to DB');
    await SQLConnection.addEntries(tables);
  }

}
