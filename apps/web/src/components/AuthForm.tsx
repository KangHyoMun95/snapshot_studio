'use client';

import { loginSchema, registerSchema } from '@snapshot/shared';
import { App, Alert, Button, Card, Form, Input, Typography } from 'antd';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import type { ZodTypeAny } from 'zod';
import { ApiRequestError } from '@/lib/api-client';
import { useLogin, useRegister } from '@/lib/api';
import { applyFieldErrors, zodRule } from '@/lib/form-errors';

type Mode = 'login' | 'register';

interface Values {
  email: string;
  password: string;
  name?: string;
}

function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

function AuthFormInner({ mode }: { mode: Mode }) {
  const [form] = Form.useForm<Values>();
  const router = useRouter();
  const params = useSearchParams();
  const { message } = App.useApp();
  const login = useLogin();
  const register = useRegister();
  const [formError, setFormError] = useState<string>();
  const isLogin = mode === 'login';
  const schema = isLogin ? loginSchema : registerSchema;
  const shape = schema.shape as Record<string, ZodTypeAny>;
  const pending = login.isPending || register.isPending;

  const onFinish = (values: Values) => {
    setFormError(undefined);
    const onSuccess = () => {
      void message.success(isLogin ? 'Đăng nhập thành công' : 'Tạo tài khoản thành công');
      router.replace(safeNext(params.get('next')));
    };
    const onError = (err: Error) => {
      if (err instanceof ApiRequestError && err.fieldErrors) {
        const rest = applyFieldErrors(
          form,
          err.fieldErrors,
          new Set(['email', 'password', 'name']),
        );
        if (rest.length) setFormError(rest.join('. '));
      } else if (err instanceof ApiRequestError && err.status === 409) {
        form.setFields([{ name: 'email', errors: [err.message] }]);
      } else {
        setFormError(err.message);
      }
    };
    if (isLogin)
      login.mutate({ email: values.email, password: values.password }, { onSuccess, onError });
    else register.mutate(values as Required<Values>, { onSuccess, onError });
  };

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <Card style={{ width: 400, maxWidth: '100%' }}>
        <Typography.Title level={3} style={{ marginTop: 0 }}>
          {isLogin ? 'Đăng nhập' : 'Tạo tài khoản'}
        </Typography.Title>
        {formError && (
          <Alert type="error" showIcon message={formError} style={{ marginBottom: 16 }} />
        )}
        <Form form={form} layout="vertical" onFinish={onFinish} requiredMark={false}>
          {!isLogin && (
            <Form.Item
              name="name"
              label="Tên hiển thị"
              validateTrigger="onBlur"
              rules={[zodRule(shape.name!)]}
            >
              <Input autoComplete="name" />
            </Form.Item>
          )}
          <Form.Item
            name="email"
            label="Email"
            validateTrigger="onBlur"
            rules={[zodRule(shape.email!)]}
          >
            <Input autoComplete="email" inputMode="email" />
          </Form.Item>
          <Form.Item
            name="password"
            label="Mật khẩu"
            validateTrigger="onBlur"
            rules={[zodRule(shape.password!)]}
          >
            <Input.Password autoComplete={isLogin ? 'current-password' : 'new-password'} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={pending}>
            {isLogin ? 'Đăng nhập' : 'Tạo tài khoản'}
          </Button>
        </Form>
        <div style={{ marginTop: 16, textAlign: 'center' }}>
          {isLogin ? (
            <>
              Chưa có tài khoản? <Link href="/register">Đăng ký</Link>
            </>
          ) : (
            <>
              Đã có tài khoản? <Link href="/login">Đăng nhập</Link>
            </>
          )}
        </div>
      </Card>
    </div>
  );
}

export function AuthForm({ mode }: { mode: Mode }) {
  return (
    <Suspense>
      <AuthFormInner mode={mode} />
    </Suspense>
  );
}
