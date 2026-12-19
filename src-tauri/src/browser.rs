//! Embedded web browser for "browser" tabs (Chess.com inside the app).
//!
//! Each browser tab owns a child webview of the main window, labelled
//! `browser-<tab id>`. The frontend reports where the tab's content area is and
//! shows or hides the webview as the tab is opened, left or covered by a menu.
//! The webview is a plain browser: remote pages get no access to the app's
//! commands (capabilities only cover the app's own pages).

use serde::Serialize;
use specta::Type;
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder},
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl,
};

use crate::error::Error;

fn label(id: &str) -> Result<String, Error> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(std::io::Error::other(format!("invalid browser tab id: {id}")).into());
    }
    Ok(format!("browser-{id}"))
}

fn parse_url(url: &str) -> Result<Url, Error> {
    let url: Url = url
        .parse()
        .map_err(|e| std::io::Error::other(format!("invalid address {url}: {e}")))?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return Err(std::io::Error::other(format!("unsupported address: {url}")).into());
    }
    Ok(url)
}

/// Sent to the frontend whenever a browser tab finishes loading a page.
#[derive(Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserPage {
    pub id: String,
    pub url: String,
}

/// Shows the browser for a tab at the given place (logical pixels in the main
/// window), creating it at `url` the first time.
#[tauri::command]
#[specta::specta]
pub async fn browser_show(
    app: AppHandle,
    id: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), Error> {
    let label = label(&id)?;
    let position = LogicalPosition::new(x, y);
    let size = LogicalSize::new(width.max(1.0), height.max(1.0));

    if let Some(webview) = app.get_webview(&label) {
        webview.set_position(position)?;
        webview.set_size(size)?;
        webview.show()?;
        return Ok(());
    }

    let window = app
        .get_window("main")
        .ok_or_else(|| std::io::Error::other("main window not found"))?;
    let tab_id = id.clone();
    let events = app.clone();
    let popup_tab_id = id.clone();
    let popup_events = app.clone();
    let builder = WebviewBuilder::new(&label, WebviewUrl::External(parse_url(&url)?))
        .on_page_load(move |_webview, payload| {
            if let PageLoadEvent::Finished = payload.event() {
                let page = BrowserPage {
                    id: tab_id.clone(),
                    url: payload.url().to_string(),
                };
                let _ = events.emit("browser-page", page);
            }
        })
        // Links and buttons that open a new browser tab (target="_blank",
        // window.open, Chess.com's puzzle "explore" button) are opened in a new
        // browser tab of the app. Without this handler they do nothing.
        .on_new_window(move |url, _features| {
            if url.scheme() == "https" || url.scheme() == "http" {
                let page = BrowserPage {
                    id: popup_tab_id.clone(),
                    url: url.to_string(),
                };
                let _ = popup_events.emit("browser-new-window", page);
                NewWindowResponse::Deny
            } else {
                // A blank pop-up the page fills in itself: let the webview open
                // its own window, since it has no address to open in a tab.
                NewWindowResponse::Allow
            }
        });
    window.add_child(builder, position, size)?;
    Ok(())
}

/// Moves and resizes a tab's browser.
#[tauri::command]
#[specta::specta]
pub async fn browser_set_bounds(
    app: AppHandle,
    id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), Error> {
    if let Some(webview) = app.get_webview(&label(&id)?) {
        webview.set_position(LogicalPosition::new(x, y))?;
        webview.set_size(LogicalSize::new(width.max(1.0), height.max(1.0)))?;
    }
    Ok(())
}

/// Hides a tab's browser, keeping its page (a game in progress keeps running).
#[tauri::command]
#[specta::specta]
pub async fn browser_hide(app: AppHandle, id: String) -> Result<(), Error> {
    if let Some(webview) = app.get_webview(&label(&id)?) {
        webview.hide()?;
    }
    Ok(())
}

/// Closes a tab's browser for good (when the tab is closed).
#[tauri::command]
#[specta::specta]
pub async fn browser_close(app: AppHandle, id: String) -> Result<(), Error> {
    if let Some(webview) = app.get_webview(&label(&id)?) {
        webview.close()?;
    }
    Ok(())
}

/// Back, forward, reload, or go to an address.
#[tauri::command]
#[specta::specta]
pub async fn browser_navigate(
    app: AppHandle,
    id: String,
    action: String,
    url: Option<String>,
) -> Result<(), Error> {
    let Some(webview) = app.get_webview(&label(&id)?) else {
        return Ok(());
    };
    match action.as_str() {
        "back" => webview.eval("history.back()")?,
        "forward" => webview.eval("history.forward()")?,
        "reload" => webview.reload()?,
        "go" => {
            let url = url.ok_or_else(|| std::io::Error::other("no address given"))?;
            webview.navigate(parse_url(&url)?)?;
        }
        other => return Err(std::io::Error::other(format!("unknown action: {other}")).into()),
    }
    Ok(())
}
