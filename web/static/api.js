export async function request(path, body) {
 const response = await fetch(path, body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {});
 if (!response.ok) throw new Error((await response.text()).trim() || `HTTP ${response.status}`);
 return response.json();
}
