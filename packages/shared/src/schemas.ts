import { z } from 'zod';

export const signupSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(120),
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});

export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  scopedDocumentIds: z.array(z.string().uuid()).nullable().optional(),
});

export const updateConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  scopedDocumentIds: z.array(z.string().uuid()).nullable().optional(),
});

export const sendMessageSchema = z.object({
  content: z.string().trim().min(1).max(4000),
});

export const documentBriefSchema = z.object({
  summary: z.string().min(1).max(1500),
  suggestedQuestions: z.array(z.string().min(1).max(300)).max(5),
});
