import '@testing-library/jest-dom/vitest';

import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

if (typeof window !== 'undefined') {
  afterEach(() => {
    cleanup();
    sessionStorage.clear();
    localStorage.clear();
    history.replaceState(null, '', '/');
  });

  // jsdom implements neither modal dialogs nor popovers; these stand-ins toggle the same attributes and events.
  const dialog = HTMLDialogElement.prototype as Partial<HTMLDialogElement> & HTMLDialogElement;
  if (typeof dialog.showModal !== 'function') {
    dialog.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
  }
  if (typeof dialog.close !== 'function') {
    dialog.close = function close(this: HTMLDialogElement, value?: string) {
      if (!this.hasAttribute('open')) return;
      if (value !== undefined) this.returnValue = value;
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
  const element = HTMLElement.prototype as Partial<HTMLElement> & HTMLElement;
  if (typeof element.showPopover !== 'function') {
    element.showPopover = function showPopover(this: HTMLElement) {
      this.dataset['popoverOpen'] = '';
    };
    element.hidePopover = function hidePopover(this: HTMLElement) {
      delete this.dataset['popoverOpen'];
    };
  }
}
