'use client';

import { createContext, useContext } from 'react';
import type { FormValues } from '@/templates/types';

export const FormValuesContext = createContext<FormValues>({});
export const useFormValues = (): FormValues => useContext(FormValuesContext);
