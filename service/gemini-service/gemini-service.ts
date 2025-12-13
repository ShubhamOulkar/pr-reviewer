/**
 * Gemini Chat Service
 */
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod'

export interface GeminiAIChatConfig {
    apiKey: string;
    model?: string;
}

export interface GeminiAIChatCompletionParams {
    userPrompt: string;
    temperature?: number;
    maxTokens?: number;
    systemPrompt: string;
    responseJson: z.core.JSONSchema.JSONSchema;
}

export class GeminiAIChatService {
    private ai: GoogleGenAI;
    private model: string;

    constructor(config: GeminiAIChatConfig) {
        this.ai = new GoogleGenAI({ apiKey: config.apiKey })
        this.model = config.model || 'gemini-2.5-flash';
    }

    /**
     * Generate chat completion using Gemini
     */
    async chatCompletion(params: GeminiAIChatCompletionParams): Promise<string> {
        const { userPrompt, temperature = 0.7, maxTokens = 500, systemPrompt, responseJson } = params;

        const response = await this.ai.models.generateContent({
            model: this.model,
            contents: userPrompt,
            config: {
                temperature: temperature,
                maxOutputTokens: maxTokens,
                systemInstruction: systemPrompt,
                responseMimeType: "application/json",
                responseJsonSchema: responseJson
            }
        })

        const data = response.text;

        if (!data) {
            throw new Error(`Gemini API error`);
        } else {
            return data
        }
    }

    /**
     * Generate response
     */
    async generateWithContext(
        userPrompt: string,
        systemPrompt: string,
        temperature: number,
        maxTokens: number,
        responseJson: z.core.JSONSchema.JSONSchema
    ): Promise<string> {

        return this.chatCompletion({
            userPrompt,
            systemPrompt,
            temperature,
            maxTokens,
            responseJson
        });
    }
}

// Singleton instance factory
let geminiAIChatInstance: GeminiAIChatService | null = null;

export function getGeminiAIChatService(): GeminiAIChatService {
    if (!geminiAIChatInstance) {
        const apiKey = process.env.GEMINI_API_KEY;
        const model = process.env.GEMINI_CHAT_MODEL;
        if (!apiKey) {
            throw new Error('GEMINI_API_KEY environment variable is not set');
        }
        geminiAIChatInstance = new GeminiAIChatService({ apiKey, model });
        console.log("Gemini connected.")
    }
    return geminiAIChatInstance;
}
