import * as bcrypt from 'bcrypt';
import {randomBytes} from 'node:crypto';

export class PasswordHelper {
  private static unknownUserHash: Promise<string> | null = null;

  public static cryptPassword(password: string): string {
    const salt = bcrypt.genSaltSync(9);
    return bcrypt.hashSync(password, salt);
  }

  public static async cryptPasswordAsync(password: string): Promise<string> {
    const salt = await bcrypt.genSalt(9);
    return await bcrypt.hash(password, salt);
  }

  /**
   * Hash of a random password. Checking a password against it takes as long as for a real user,
   * so the response time of a login does not tell if the user exists.
   */
  public static getUnknownUserHashAsync(): Promise<string> {
    if (!this.unknownUserHash) {
      this.unknownUserHash = this.cryptPasswordAsync(randomBytes(32).toString('base64url')).catch((err: unknown) => {
        this.unknownUserHash = null;
        throw err;
      });
    }
    return this.unknownUserHash;
  }

  public static async comparePasswordAsync(
    password: string | null | undefined,
    encryptedPassword: string | null | undefined
  ): Promise<boolean> {
    // bcrypt throws on a missing value, which is a failed comparison too
    if (password == null || !encryptedPassword) {
      return false;
    }
    try {
      return await bcrypt.compare(password, encryptedPassword);
    } catch {
      return false;
    }
  }

  public static comparePassword(
      password: string,
      encryptedPassword: string
  ): boolean {
    try {
      return bcrypt.compareSync(password, encryptedPassword);
    } catch {
      // a malformed hash matches no password
    }
    return false;
  }
}
