import type { Kind } from '@srs-studio/core';
import type { ComponentType } from 'react';

import { KindView } from '../screens/kind/KindView.js';
import { NewRequirement, RequirementDetail } from '../screens/item/index.js';
import type { DetailProps } from './extension.js';

// What the detail pane shows for an item of each kind; every kind not listed gets the generic read-only
// view built from its schema.
const detailViews: Partial<Record<Kind, ComponentType<DetailProps>>> = {
  requirement: RequirementDetail,
};

export function detailFor(kind: Kind): ComponentType<DetailProps> {
  return detailViews[kind] ?? KindView;
}

// Shown when the address selects `item=new` (from "Add your first requirement").
export const NewItemView: ComponentType = NewRequirement;
