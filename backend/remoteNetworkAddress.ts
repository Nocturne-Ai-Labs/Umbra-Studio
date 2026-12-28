import { generationRules } from './native/GenerationRules';
import { listenerAddresses } from './native/RemoteAccessRules';

export { formatUrlHost } from './native/RemoteAccessRules';
export const { getListenerClientHost, buildListenerOrigin, buildTailscaleServeOrigin, localFetchHost } =
  listenerAddresses(generationRules);
