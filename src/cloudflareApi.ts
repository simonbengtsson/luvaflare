const API = "https://api.cloudflare.com/client/v4"

export type Api = ReturnType<typeof createApi>

// Calls the Cloudflare API with the user's token and returns `result`
export function createApi(token: string) {
  return async function api<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body && !(body instanceof FormData)
          ? { "content-type": "application/json" }
          : {}),
      },
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    })
    const json = (await response.json().catch(() => null)) as {
      result?: T
      errors?: { code: number; message: string }[]
    } | null
    if (!response.ok) {
      const message = json?.errors?.map((error) => error.message).join(", ")
      throw new Error(`${method} ${path}: ${response.status} ${message ?? ""}`)
    }
    return json?.result as T
  }
}
