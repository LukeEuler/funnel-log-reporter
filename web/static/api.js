export async function request(path, body) {
 const response = await fetch(path, body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {});
 if (!response.ok) {const error=new Error((await response.text()).trim() || `HTTP ${response.status}`);error.status=response.status;throw error;}
 return response.json();
}
