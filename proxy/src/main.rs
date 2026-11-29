use std::{env, error::Error, time::Duration};

use axum::{
    Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use reqwest::{Client, Url};

#[derive(Clone)]
struct Upstream {
    client: Client,
    endpoint: Url,
    authorization: HeaderValue,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let endpoint = Url::parse(&env::var("UPSTREAM_CHAT_URL")?)?;
    if endpoint.scheme() != "https"
        && !(endpoint.scheme() == "http"
            && matches!(
                endpoint.host_str(),
                Some("localhost" | "127.0.0.1" | "[::1]")
            ))
    {
        return Err("UPSTREAM_CHAT_URL requires HTTPS or loopback HTTP".into());
    }
    let key = env::var("UPSTREAM_API_KEY")?;
    if key.trim().is_empty() {
        return Err("UPSTREAM_API_KEY is empty".into());
    }
    let mut authorization = HeaderValue::from_str(&format!("Bearer {key}"))?;
    authorization.set_sensitive(true);
    let upstream = Upstream {
        client: Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(180))
            .redirect(reqwest::redirect::Policy::none())
            .build()?,
        endpoint,
        authorization,
    };
    let port = env::var("PROXY_PORT")
        .unwrap_or_else(|_| "8787".into())
        .parse::<u16>()?;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    eprintln!("Proxy listening on http://{}", listener.local_addr()?);
    let app = Router::new()
        .route("/v1/chat/completions", post(chat))
        .layer(DefaultBodyLimit::max(16 * 1024 * 1024))
        .with_state(upstream);
    axum::serve(listener, app).await?;
    Ok(())
}

async fn chat(State(upstream): State<Upstream>, headers: HeaderMap, body: Bytes) -> Response {
    // A cross-origin browser page must not be able to spend the local API key.
    if headers.contains_key(header::ORIGIN) {
        return StatusCode::FORBIDDEN.into_response();
    }

    let result = upstream
        .client
        .post(upstream.endpoint)
        .header(header::AUTHORIZATION, upstream.authorization)
        .header(header::CONTENT_TYPE, "application/json")
        .body(body)
        .send()
        .await;

    let response = match result {
        Ok(response) => response,
        Err(error) if error.is_timeout() => {
            return (StatusCode::GATEWAY_TIMEOUT, "Upstream timed out").into_response();
        }
        Err(_) => return (StatusCode::BAD_GATEWAY, "Upstream unavailable").into_response(),
    };
    let headers = response.headers().clone();
    let status = response.status();
    let stream = futures_util::stream::try_unfold(response, |mut response| async {
        Ok::<_, reqwest::Error>(response.chunk().await?.map(|chunk| (chunk, response)))
    });
    let mut downstream = (status, Body::from_stream(stream)).into_response();
    for name in [
        header::CONTENT_TYPE,
        header::CACHE_CONTROL,
        header::RETRY_AFTER,
    ] {
        if let Some(value) = headers.get(&name) {
            downstream.headers_mut().insert(name, value.clone());
        }
    }
    downstream
}
