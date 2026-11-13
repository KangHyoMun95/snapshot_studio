import type { ComponentType } from 'react';
import type { FormDefinition } from '@/forms/types';
import type { SnapDefinition, SnapProps, Viewport } from '@/snaps/types';

/** Hàm ánh xạ dữ liệu form -> props của snap. Đây là nơi duy nhất nối hai phía. */
export type TemplateMapping<TForm, TSnap> = (form: TForm) => TSnap;

export interface TemplateMeta {
  id: string;
  name: string;
  description: string;
  /** Số nguyên, tăng khi schema form thay đổi. */
  version: number;
}

export interface TemplateInput<TForm, TSnap> extends TemplateMeta {
  form: FormDefinition<TForm>;
  snap: SnapDefinition<TSnap>;
  mapping: TemplateMapping<TForm, TSnap>;
  /** Chuyển dữ liệu preset cũ sang schema form hiện tại. */
  migrate?: (oldData: unknown, fromVersion: number) => unknown;
}

/** Dạng đã ghép, UI dùng: `Preview` nhận dữ liệu FORM và tự map sang snap. */
export interface TemplateDefinition<TForm> extends TemplateMeta {
  viewport: Viewport;
  schema: FormDefinition<TForm>['schema'];
  defaultValues: TForm;
  fields: FormDefinition<TForm>['fields'];
  Preview: ComponentType<SnapProps<TForm>>;
  migrate?: (oldData: unknown, fromVersion: number) => unknown;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTemplate = TemplateDefinition<any>;

export function defineTemplate<TForm, TSnap>(
  input: TemplateInput<TForm, TSnap>,
): TemplateDefinition<TForm> {
  const { form, snap, mapping, ...meta } = input;
  const { Component } = snap;
  function Preview({ data }: SnapProps<TForm>) {
    return <Component data={mapping(data)} />;
  }
  return {
    ...meta,
    viewport: snap.viewport,
    schema: form.schema,
    defaultValues: form.defaultValues,
    fields: form.fields,
    Preview,
  };
}
