import { AuthenticatedUserContext } from '../../shared/contracts/agent-request.schema.js';

export interface RepositoryContext {
  authContext?: AuthenticatedUserContext;
}

