//! Minimal C-ABI wrapper so the engine runs in a browser without wasm-bindgen.
//!
//! JS side: `p = alloc(n)`, write UTF-8 request at p, `r = call(p, n)`,
//! result pointer = r >> 32, length = r & 0xffffffff, then `dealloc` both.

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr` must come from [`alloc`] with the same `len`.
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
}

/// # Safety
/// `ptr..ptr+len` must be a valid UTF-8 request written into memory from [`alloc`].
#[no_mangle]
pub unsafe extern "C" fn call(ptr: *const u8, len: usize) -> u64 {
    let req = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)).unwrap_or("");
    let out = toroid_core::api::handle_json(req).into_bytes();
    let n = out.len();
    let p = alloc(n);
    std::ptr::copy_nonoverlapping(out.as_ptr(), p, n);
    ((p as u64) << 32) | n as u64
}
