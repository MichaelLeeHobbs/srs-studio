import type { RequestStatusResponse } from '@srs-studio/core';

import { useApiQuery, useProject, type Query } from '../../api/react.js';

// Every request, re-read on each `requests` event.
export function useRequests(): Query<readonly RequestStatusResponse[]> {
  const { requestsRevision } = useProject();
  return useApiQuery(`requests:${String(requestsRevision)}`, async (api, signal) => (await api.requests(signal)).requests);
}
