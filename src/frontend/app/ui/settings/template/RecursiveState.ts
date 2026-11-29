import type {IPropertyMetadata} from 'typeconfig/common';
import type {TAGS} from '../../../../../common/config/public/ClientConfig';

/** Configuration object created by the web config builder. */
export interface StatefulConfig {
  __state: Record<string, RecursiveState>;
  __propPath?: string;
  enabled?: boolean;
  toJSON(): Record<string, unknown>;
}

/** Typeconfig property and the settings UI state attached to it. */
export interface RecursiveState extends Omit<IPropertyMetadata<unknown, unknown, TAGS>, 'default' | 'hardDefault'> {
  default?: unknown;
  hardDefault?: unknown;
  shouldHide?: () => boolean;
  onChange?: () => void;
  original?: unknown;
  rootConfig?: StatefulConfig;
  keys?: string[];
}
