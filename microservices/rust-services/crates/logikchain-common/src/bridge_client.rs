use serde_json::{json, Value};
use std::time::Duration;
use tracing::error;

#[derive(Clone)]
pub struct BridgeClient {
    bridge_url: String,
    client: reqwest::Client,
}

impl BridgeClient {
    pub fn new(bridge_url: String) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_default();
        Self {
            bridge_url: bridge_url.trim_end_matches('/').to_string(),
            client,
        }
    }

    async fn get_cloud_run_id_token(&self) -> Option<String> {
        if !self.bridge_url.starts_with("https://") {
            return None;
        }
        let parsed = reqwest::Url::parse(&self.bridge_url).ok()?;
        let origin = format!("{}://{}", parsed.scheme(), parsed.host_str()?);
        let metadata_url = format!(
            "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience={}",
            origin
        );
        let resp = self
            .client
            .get(&metadata_url)
            .header("Metadata-Flavor", "Google")
            .timeout(Duration::from_secs(2))
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let token = resp.text().await.ok()?.trim().to_string();
        if token.is_empty() { None } else { Some(token) }
    }

    pub async fn request(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<(u16, Value), String> {
        let url = format!("{}{}", self.bridge_url, path);
        let mut req = self.client.request(method, &url);
        if let Some(token) = self.get_cloud_run_id_token().await {
            req = req.bearer_auth(token);
        }
        if let Some(payload) = body {
            req = req.json(&payload);
        }
        let resp = req.send().await.map_err(|e| {
            error!(error = %e, url = %url, "BridgeClient request failed");
            e.to_string()
        })?;
        let status = resp.status().as_u16();
        let data = resp.json::<Value>().await.unwrap_or_else(|_| json!({}));
        Ok((status, data))
    }

    pub async fn list_collection(
        &self,
        collection: &str,
        query: Option<&str>,
    ) -> Result<Vec<Value>, String> {
        let path = match query {
            Some(q) if !q.is_empty() => format!("/v1/bridge/firestore/{}?{}", collection, q),
            _ => format!("/v1/bridge/firestore/{}", collection),
        };
        let (status, data) = self.request(reqwest::Method::GET, &path, None).await?;
        if status >= 400 {
            return Err(format!("Bridge returned status {}: {}", status, data));
        }
        Ok(data
            .get("items")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default())
    }

    pub async fn get_doc(&self, collection: &str, doc_id: &str) -> Result<Option<Value>, String> {
        let path = format!("/v1/bridge/firestore/{}/{}", collection, doc_id);
        let (status, data) = self.request(reqwest::Method::GET, &path, None).await?;
        if status == 404 {
            return Ok(None);
        }
        if status >= 400 {
            return Err(format!("Bridge returned status {}: {}", status, data));
        }
        Ok(data.get("item").cloned())
    }

    pub async fn upsert_doc(&self, collection: &str, doc: Value) -> Result<Value, String> {
        let path = format!("/v1/bridge/firestore/{}", collection);
        let (status, data) = self.request(reqwest::Method::POST, &path, Some(doc)).await?;
        if status >= 400 {
            return Err(format!("Bridge returned status {}: {}", status, data));
        }
        Ok(data.get("item").cloned().unwrap_or(data))
    }

    pub async fn patch_doc(
        &self,
        collection: &str,
        doc_id: &str,
        updates: Value,
    ) -> Result<Option<Value>, String> {
        let path = format!("/v1/bridge/firestore/{}/{}", collection, doc_id);
        let (status, data) = self
            .request(reqwest::Method::PATCH, &path, Some(updates))
            .await?;
        if status == 404 {
            return Ok(None);
        }
        if status >= 400 {
            return Err(format!("Bridge returned status {}: {}", status, data));
        }
        Ok(data.get("item").cloned())
    }

    pub async fn delete_doc(&self, collection: &str, doc_id: &str) -> Result<bool, String> {
        let path = format!("/v1/bridge/firestore/{}/{}", collection, doc_id);
        let (status, data) = self.request(reqwest::Method::DELETE, &path, None).await?;
        if status == 404 {
            return Ok(false);
        }
        if status >= 400 {
            return Err(format!("Bridge returned status {}: {}", status, data));
        }
        Ok(true)
    }

    pub async fn get_collection(&self, collection: &str, limit: usize) -> Result<Vec<Value>, String> {
        let path = format!("/v1/bridge/firestore/{}?limit={}", collection, limit);
        let (status, data) = self.request(reqwest::Method::GET, &path, None).await?;
        if status >= 400 {
            return Err(format!("Bridge returned status {}: {}", status, data));
        }
        Ok(data
            .get("items")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default())
    }
}
