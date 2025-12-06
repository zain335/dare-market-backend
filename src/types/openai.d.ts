declare module "openai" {
  export default class OpenAI {
    constructor(options: { apiKey: string });
    moderations: {
      create(args: { model: string; input: string }): Promise<unknown>;
    };
  }
}


