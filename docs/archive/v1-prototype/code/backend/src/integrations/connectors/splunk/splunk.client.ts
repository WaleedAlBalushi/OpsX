import * as https from 'node:https';


export interface SplunkClientConfig {
  baseUrl: string;

  username: string;

  password: string;

  rejectUnauthorized?: boolean;
}


export type SplunkSearchResult =
  Record<string, string>;


export class SplunkClient {
  constructor(
    private readonly config:
      SplunkClientConfig,
  ) {}


  private async request(
    method: 'GET' | 'POST',
    path: string,
    body?: string,
  ): Promise<string> {
    const url =
      new URL(
        path,
        this.config.baseUrl,
      );


    const authorization =
      Buffer.from(
        `${this.config.username}:${this.config.password}`,
      ).toString('base64');


    return new Promise(
      (resolve, reject) => {
        const request =
          https.request(
            {
              protocol: url.protocol,

              hostname: url.hostname,

              port:
                url.port ||
                443,

              path:
                `${url.pathname}${url.search}`,

              method,

              rejectUnauthorized:
                this.config
                  .rejectUnauthorized ??
                true,

              headers: {
                Authorization:
                  `Basic ${authorization}`,

                Accept:
                  'application/json',

                ...(body
                  ? {
                      'Content-Type':
                        'application/x-www-form-urlencoded',

                      'Content-Length':
                        Buffer.byteLength(
                          body,
                        ),
                    }
                  : {}),
              },
            },

            (response) => {
              let data = '';


              response.setEncoding(
                'utf8',
              );


              response.on(
                'data',
                (chunk) => {
                  data += chunk;
                },
              );


              response.on(
                'end',
                () => {
                  const status =
                    response.statusCode ??
                    0;


                  if (
                    status >= 200 &&
                    status < 300
                  ) {
                    resolve(data);

                    return;
                  }


                  reject(
                    new Error(
                      `Splunk request failed with HTTP ${status}`,
                    ),
                  );
                },
              );
            },
          );


        request.on(
          'error',
          reject,
        );


        if (body) {
          request.write(body);
        }


        request.end();
      },
    );
  }


  async testConnection():
    Promise<boolean> {
    try {
      await this.request(
        'GET',
        '/services/server/info?output_mode=json',
      );

      return true;

    } catch {
      return false;
    }
  }


  async exportSearch(
    search: string,
  ): Promise<SplunkSearchResult[]> {
    const params =
      new URLSearchParams();


    params.set(
      'output_mode',
      'json',
    );


    params.set(
      'search',
      search,
    );


    const response =
      await this.request(
        'POST',
        '/services/search/jobs/export',
        params.toString(),
      );


    const results:
      SplunkSearchResult[] = [];


    for (
      const line
      of response.split('\n')
    ) {
      const trimmed =
        line.trim();


      if (!trimmed) {
        continue;
      }


      const parsed =
        JSON.parse(trimmed) as {
          result?: SplunkSearchResult;
        };


      if (parsed.result) {
        results.push(
          parsed.result,
        );
      }
    }


    return results;
  }
}

