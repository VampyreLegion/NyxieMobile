//! Native iOS picture view component (`looi.WebImageView`).
//! Loads a remote URL via URLSession on-device and renders it aspect-fit; no app server involved.
use nsh_core::JsonValue;
use nsh_platform_ios::{ComponentContext, ComponentFactory, NativeComponent};
use objc2_ui_kit::UIView;
use std::{
    ffi::{CString, c_char, c_void},
    rc::Rc,
    sync::Arc,
};

unsafe extern "C" {
    fn looi_web_image_view_create() -> *mut c_void;
    fn looi_web_image_view_set_url(view: *mut c_void, url: *const c_char);
    fn looi_web_image_view_release(view: *mut c_void);
}

struct ViewHandle(*mut c_void);

// The ObjC entrypoints hop to the main queue when called off-main.
unsafe impl Send for ViewHandle {}
unsafe impl Sync for ViewHandle {}

impl Drop for ViewHandle {
    fn drop(&mut self) {
        unsafe {
            looi_web_image_view_release(self.0);
        }
    }
}

struct WebImageView {
    view: Arc<ViewHandle>,
    #[allow(dead_code)]
    context: ComponentContext,
}

impl NativeComponent for WebImageView {
    fn view(&self) -> &UIView {
        unsafe { &*self.view.0.cast::<UIView>() }
    }

    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        if name != "url" {
            return;
        }
        let url = value.and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
        let c_string = match CString::new(url) {
            Ok(value) => value,
            Err(_) => return,
        };
        unsafe {
            looi_web_image_view_set_url(self.view.0, c_string.as_ptr());
        }
    }
}

pub fn factory() -> ComponentFactory {
    Rc::new(|context| {
        Box::new(WebImageView {
            view: Arc::new(ViewHandle(unsafe { looi_web_image_view_create() })),
            context,
        })
    })
}
