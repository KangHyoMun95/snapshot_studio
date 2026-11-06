'use client';

import type { ComponentType, ReactNode } from 'react';
import type { FieldConfig, FormValues, InputConfig, InputType } from '@/templates/types';

/* ----------------------------- Input (leaf) ------------------------------ */

export interface ControlProps<K extends InputType = InputType> {
  config: Extract<InputConfig, { type: K }>;
  /** Giá trị hiện tại của toàn form (cho select/cột động). */
  values: FormValues;
  value?: unknown;
  onChange?: (value: unknown) => void;
  id?: string;
}

export interface InputDefinition<K extends InputType = InputType> {
  Control: ComponentType<ControlProps<K>>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const inputRegistry = new Map<string, InputDefinition<any>>();

/** Đăng ký loại ô nhập mới (xem InputConfigMap trong templates/types.ts). */
export function registerInput<K extends InputType>(type: K, def: InputDefinition<K>): void {
  inputRegistry.set(type, def);
}
export function getInput(type: string): InputDefinition | undefined {
  return inputRegistry.get(type);
}

/* --------------------------- Block (group/table) ------------------------- */

export interface BlockContext {
  values: FormValues;
  renderField: (field: FieldConfig, key: string | number) => ReactNode;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type BlockRenderer = (field: any, ctx: BlockContext) => ReactNode;
const blockRegistry = new Map<string, BlockRenderer>();

/** Đăng ký loại field dạng khối (như `group`, `table`). */
export function registerBlock(type: string, renderer: BlockRenderer): void {
  blockRegistry.set(type, renderer);
}
export function getBlock(type: string): BlockRenderer | undefined {
  return blockRegistry.get(type);
}
