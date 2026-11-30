import type { RequestStatusResponse } from '@srs-studio/core';
import { useEffect, useRef } from 'react';

import { useSnapshot } from '../../api/react.js';
import type { GlobalFeature, Screen } from '../../app/extension.js';
import { navigate, PARAM, useSearch } from '../../app/router.js';
import { plural } from '../../ui/format.js';
import { useToast, type ToastInput } from '../../ui/Toast.js';
import { isOpen, openRequest, REQUEST_PARAM, waitingRows } from './model.js';
import { RequestDrawer } from './RequestDrawer.js';
import { RequestsScreen } from './RequestsScreen.js';
import { useRequests } from './useRequests.js';

import './requests.css';

function requestToast(request: RequestStatusResponse, waiting: number): ToastInput {
  const who = request.session === null ? 'An agent' : `Session ${request.session}`;
  return {
    id: `request-${request.request}`,
    title: `An agent asks you to accept ${plural(waiting, 'row')}`,
    detail: request.branch === null ? who : `${who} on branch ${request.branch}`,
    action: {
      label: 'Review',
      onClick: () => {
        openRequest(request.request);
      },
    },
  };
}

// Mounted once at the app root: a toast for each request that arrives, and the drawer for whichever
// request the address names, over any screen.
export const RequestsFeature: GlobalFeature = function RequestsFeature() {
  const snapshot = useSnapshot();
  const toast = useToast();
  const requests = useRequests();
  const open = useSearch().get(REQUEST_PARAM);
  const announced = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (requests.data === null) return;
    const waiting = requests.data.filter((request) => isOpen(request, snapshot));
    if (announced.current === null) {
      // Requests already open when the client starts get one summary toast rather than one each.
      announced.current = new Set(requests.data.map((request) => request.request));
      if (waiting.length > 0) {
        toast.show({
          id: 'requests-open',
          title: `${plural(waiting.length, 'request')} from agents ${waiting.length === 1 ? 'waits' : 'wait'} for you`,
          action: {
            label: 'Show requests',
            onClick: () => {
              navigate({ [PARAM.view]: requestsScreen.id });
            },
          },
        });
      }
      return;
    }
    for (const request of waiting) {
      if (announced.current.has(request.request)) continue;
      announced.current.add(request.request);
      toast.show(requestToast(request, waitingRows(request, snapshot).length));
    }
  }, [requests.data, snapshot, toast]);

  if (open === null) return null;
  return <RequestDrawer key={open} request={open} status={requests.data?.find((request) => request.request === open)} />;
};

export const requestsScreen: Screen = {
  id: 'requests',
  title: 'Requests',
  key: 'r',
  // Requests are about requirements, so the screen appears with the first one. Whether any request exists
  // is not known synchronously here (the snapshot does not carry requests).
  visible: ({ snapshot }) => snapshot.items.some((item) => item.kind === 'requirement'),
  Component: RequestsScreen,
};
