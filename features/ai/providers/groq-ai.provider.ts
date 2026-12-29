import { AppError } from "@/lib/errors";
import Groq from "groq-sdk";
import { PromptMessages } from "../prompts";
import { AIProvider } from "./index";

export class GroqAIProvider extends AIProvider {
  readonly name = "groq-ai";

  private readonly client: Groq;

  constructor(private readonly apiKey: string) {
    super();
    this.client = new Groq({ apiKey: this.apiKey });
  }

  async generate(messages: PromptMessages): Promise<string> {
    const response = await this.client.chat.completions.create({
      // The fallback when Gemini fails. Groq retired llama-3.3-70b-versatile;
      // list the models a key can use with GET https://api.groq.com/openai/v1/models.
      model: "openai/gpt-oss-120b",
      // A reasoning model: keep its reasoning short and out of the reply.
      reasoning_effort: "low",
      include_reasoning: false,
      messages: messages.map((p) => {
        return {
          role: p.role,
          content: p.content,
        };
      }),
    });
    const content = response?.choices?.[0]?.message?.content;
    if (!content)
      throw new AppError("Failed to generate AI response", {
        code: "AI_RESPONSE_EMPTY",
      });
    return content;
  }
}
