// Interface file for extism-js: declares the plugin's exports and the
// Navidrome host functions it imports. Every host function takes a pointer to
// a JSON request in plugin memory and returns a pointer to a JSON response.

declare module "main" {
  export function nd_on_init(): I32;
  export function nd_scheduler_callback(): I32;
}

declare module "extism:host" {
  interface user {
    http_send(ptr: I64): I64;
    scheduler_schedulerecurring(ptr: I64): I64;
    scheduler_scheduleonetime(ptr: I64): I64;
    scheduler_cancelschedule(ptr: I64): I64;
    subsonicapi_call(ptr: I64): I64;
    matcher_matchsongs(ptr: I64): I64;
    users_getusers(ptr: I64): I64;
    kvstore_get(ptr: I64): I64;
    kvstore_set(ptr: I64): I64;
    kvstore_setwithttl(ptr: I64): I64;
    kvstore_delete(ptr: I64): I64;
    scrobbleretriever_getfirsttimestamp(ptr: I64): I64;
    scrobbleretriever_getscrobbles(ptr: I64): I64;
  }
}
