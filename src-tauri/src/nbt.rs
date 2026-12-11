use flate2::read::{GzDecoder, ZlibDecoder};
use flate2::write::{GzEncoder, ZlibEncoder};
use flate2::Compression;
use std::collections::HashMap;
use std::io::{Cursor, Read, Write};

#[derive(Debug, Clone, PartialEq)]
pub enum NbtTag {
    End,
    Byte(i8),
    Short(i16),
    Int(i32),
    Long(i64),
    Float(f32),
    Double(f64),
    ByteArray(Vec<u8>),
    String(String),
    List(Vec<NbtTag>),
    Compound(HashMap<String, NbtTag>),
    IntArray(Vec<i32>),
    LongArray(Vec<i64>),
}

impl NbtTag {
    pub fn tag_id(&self) -> u8 {
        match self {
            NbtTag::End => 0,
            NbtTag::Byte(_) => 1,
            NbtTag::Short(_) => 2,
            NbtTag::Int(_) => 3,
            NbtTag::Long(_) => 4,
            NbtTag::Float(_) => 5,
            NbtTag::Double(_) => 6,
            NbtTag::ByteArray(_) => 7,
            NbtTag::String(_) => 8,
            NbtTag::List(_) => 9,
            NbtTag::Compound(_) => 10,
            NbtTag::IntArray(_) => 11,
            NbtTag::LongArray(_) => 12,
        }
    }

    pub fn as_compound(&self) -> Option<&HashMap<String, NbtTag>> {
        if let NbtTag::Compound(map) = self {
            Some(map)
        } else {
            None
        }
    }

    pub fn get(&self, key: &str) -> Option<&NbtTag> {
        self.as_compound()?.get(key)
    }

    pub fn as_i32(&self) -> Option<i32> {
        match self {
            NbtTag::Byte(v) => Some(*v as i32),
            NbtTag::Short(v) => Some(*v as i32),
            NbtTag::Int(v) => Some(*v),
            NbtTag::Long(v) => Some(*v as i32),
            _ => None,
        }
    }

    pub fn as_i64(&self) -> Option<i64> {
        match self {
            NbtTag::Byte(v) => Some(*v as i64),
            NbtTag::Short(v) => Some(*v as i64),
            NbtTag::Int(v) => Some(*v as i64),
            NbtTag::Long(v) => Some(*v),
            _ => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        if let NbtTag::String(s) = self {
            Some(s.as_str())
        } else {
            None
        }
    }

    pub fn as_list(&self) -> Option<&[NbtTag]> {
        if let NbtTag::List(list) = self {
            Some(list.as_slice())
        } else {
            None
        }
    }

    pub fn as_byte_array(&self) -> Option<&[u8]> {
        if let NbtTag::ByteArray(arr) = self {
            Some(arr.as_slice())
        } else {
            None
        }
    }

    pub fn as_int_array(&self) -> Option<&[i32]> {
        if let NbtTag::IntArray(arr) = self {
            Some(arr.as_slice())
        } else {
            None
        }
    }

    pub fn as_long_array(&self) -> Option<&[i64]> {
        if let NbtTag::LongArray(arr) = self {
            Some(arr.as_slice())
        } else {
            None
        }
    }
}

struct FastReader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> FastReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    #[inline]
    fn read_bytes(&mut self, len: usize) -> Result<&'a [u8], String> {
        if self.pos + len > self.data.len() {
            return Err("Unexpected EOF while reading NBT".to_string());
        }
        let slice = &self.data[self.pos..self.pos + len];
        self.pos += len;
        Ok(slice)
    }

    #[inline]
    fn read_u8(&mut self) -> Result<u8, String> {
        Ok(self.read_bytes(1)?[0])
    }

    #[inline]
    fn read_i8(&mut self) -> Result<i8, String> {
        Ok(self.read_u8()? as i8)
    }

    #[inline]
    fn read_u16(&mut self) -> Result<u16, String> {
        let b = self.read_bytes(2)?;
        Ok(u16::from_be_bytes([b[0], b[1]]))
    }

    #[inline]
    fn read_i16(&mut self) -> Result<i16, String> {
        let b = self.read_bytes(2)?;
        Ok(i16::from_be_bytes([b[0], b[1]]))
    }

    #[inline]
    fn read_i32(&mut self) -> Result<i32, String> {
        let b = self.read_bytes(4)?;
        Ok(i32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    }

    #[inline]
    fn read_i64(&mut self) -> Result<i64, String> {
        let b = self.read_bytes(8)?;
        Ok(i64::from_be_bytes([
            b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        ]))
    }

    #[inline]
    fn read_string(&mut self) -> Result<String, String> {
        let len = self.read_u16()? as usize;
        let bytes = self.read_bytes(len)?;
        Ok(String::from_utf8_lossy(bytes).into_owned())
    }

    fn read_payload(&mut self, tag_type: u8, depth: usize) -> Result<NbtTag, String> {
        if depth > 512 {
            return Err("NBT nesting depth limit exceeded".to_string());
        }
        match tag_type {
            0 => Ok(NbtTag::End),
            1 => Ok(NbtTag::Byte(self.read_i8()?)),
            2 => Ok(NbtTag::Short(self.read_i16()?)),
            3 => Ok(NbtTag::Int(self.read_i32()?)),
            4 => Ok(NbtTag::Long(self.read_i64()?)),
            5 => Ok(NbtTag::Float(f32::from_bits(self.read_i32()? as u32))),
            6 => Ok(NbtTag::Double(f64::from_bits(self.read_i64()? as u64))),
            7 => {
                let len = self.read_i32()?;
                if len < 0 {
                    return Err("Negative ByteArray length".to_string());
                }
                let bytes = self.read_bytes(len as usize)?;
                Ok(NbtTag::ByteArray(bytes.to_vec()))
            }
            8 => Ok(NbtTag::String(self.read_string()?)),
            9 => {
                let elem_type = self.read_u8()?;
                let len = self.read_i32()?;
                if len <= 0 {
                    return Ok(NbtTag::List(Vec::new()));
                }
                let count = len as usize;
                let mut items = Vec::with_capacity(count.min(4096));
                for _ in 0..count {
                    items.push(self.read_payload(elem_type, depth + 1)?);
                }
                Ok(NbtTag::List(items))
            }
            10 => {
                let mut map = HashMap::new();
                loop {
                    let entry_type = self.read_u8()?;
                    if entry_type == 0 {
                        break;
                    }
                    let name = self.read_string()?;
                    let value = self.read_payload(entry_type, depth + 1)?;
                    map.insert(name, value);
                }
                Ok(NbtTag::Compound(map))
            }
            11 => {
                let len = self.read_i32()?;
                if len < 0 {
                    return Err("Negative IntArray length".to_string());
                }
                let count = len as usize;
                let raw = self.read_bytes(count.checked_mul(4).ok_or("IntArray overflow")?)?;
                let mut vec = Vec::with_capacity(count);
                for chunk in raw.chunks_exact(4) {
                    vec.push(i32::from_be_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
                }
                Ok(NbtTag::IntArray(vec))
            }
            12 => {
                let len = self.read_i32()?;
                if len < 0 {
                    return Err("Negative LongArray length".to_string());
                }
                let count = len as usize;
                let raw = self.read_bytes(count.checked_mul(8).ok_or("LongArray overflow")?)?;
                let mut vec = Vec::with_capacity(count);
                for chunk in raw.chunks_exact(8) {
                    vec.push(i64::from_be_bytes([
                        chunk[0], chunk[1], chunk[2], chunk[3], chunk[4], chunk[5], chunk[6],
                        chunk[7],
                    ]));
                }
                Ok(NbtTag::LongArray(vec))
            }
            other => Err(format!("Unknown NBT tag type: {other}")),
        }
    }
}

pub fn parse_nbt_slice(bytes: &[u8]) -> Result<NbtTag, String> {
    let mut reader = FastReader::new(bytes);
    let root_type = reader.read_u8()?;
    if root_type == 0 {
        return Ok(NbtTag::End);
    }
    // Root tag in standard Java NBT has a 2-byte name (1.20.2+ network NBT omits root name, handle standard file NBT)
    let _root_name = reader.read_string()?;
    reader.read_payload(root_type, 0)
}

pub fn parse_maybe_gzipped_nbt(bytes: &[u8]) -> Result<NbtTag, String> {
    if bytes.len() >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b {
        let mut decoder = GzDecoder::new(Cursor::new(bytes));
        let mut out = Vec::new();
        decoder
            .read_to_end(&mut out)
            .map_err(|e| format!("Failed to decompress GZip NBT: {e}"))?;
        parse_nbt_slice(&out)
    } else if bytes.len() >= 2 && bytes[0] == 0x78 {
        let mut decoder = ZlibDecoder::new(Cursor::new(bytes));
        let mut out = Vec::new();
        decoder
            .read_to_end(&mut out)
            .map_err(|e| format!("Failed to decompress Zlib NBT: {e}"))?;
        parse_nbt_slice(&out)
    } else {
        parse_nbt_slice(bytes)
    }
}

fn write_string(out: &mut Vec<u8>, s: &str) {
    let bytes = s.as_bytes();
    let len = bytes.len().min(u16::MAX as usize) as u16;
    out.extend_from_slice(&len.to_be_bytes());
    out.extend_from_slice(&bytes[..len as usize]);
}

fn write_payload(out: &mut Vec<u8>, tag: &NbtTag) {
    match tag {
        NbtTag::End => {}
        NbtTag::Byte(v) => out.push(*v as u8),
        NbtTag::Short(v) => out.extend_from_slice(&v.to_be_bytes()),
        NbtTag::Int(v) => out.extend_from_slice(&v.to_be_bytes()),
        NbtTag::Long(v) => out.extend_from_slice(&v.to_be_bytes()),
        NbtTag::Float(v) => out.extend_from_slice(&v.to_bits().to_be_bytes()),
        NbtTag::Double(v) => out.extend_from_slice(&v.to_bits().to_be_bytes()),
        NbtTag::ByteArray(arr) => {
            out.extend_from_slice(&(arr.len() as i32).to_be_bytes());
            out.extend_from_slice(arr);
        }
        NbtTag::String(s) => write_string(out, s),
        NbtTag::List(items) => {
            let elem_id = items.first().map(|t| t.tag_id()).unwrap_or(0);
            out.push(elem_id);
            out.extend_from_slice(&(items.len() as i32).to_be_bytes());
            for item in items {
                write_payload(out, item);
            }
        }
        NbtTag::Compound(map) => {
            for (k, v) in map {
                let id = v.tag_id();
                if id == 0 {
                    continue;
                }
                out.push(id);
                write_string(out, k);
                write_payload(out, v);
            }
            out.push(0);
        }
        NbtTag::IntArray(arr) => {
            out.extend_from_slice(&(arr.len() as i32).to_be_bytes());
            for v in arr {
                out.extend_from_slice(&v.to_be_bytes());
            }
        }
        NbtTag::LongArray(arr) => {
            out.extend_from_slice(&(arr.len() as i32).to_be_bytes());
            for v in arr {
                out.extend_from_slice(&v.to_be_bytes());
            }
        }
    }
}

pub fn encode_nbt_root(root_name: &str, tag: &NbtTag) -> Vec<u8> {
    let mut out = Vec::with_capacity(512);
    out.push(tag.tag_id());
    write_string(&mut out, root_name);
    write_payload(&mut out, tag);
    out
}

pub fn encode_gzipped_nbt(root_name: &str, tag: &NbtTag) -> Result<Vec<u8>, String> {
    let raw = encode_nbt_root(root_name, tag);
    let mut enc = GzEncoder::new(Vec::new(), Compression::default());
    enc.write_all(&raw)
        .map_err(|e| format!("GZip encode error: {e}"))?;
    enc.finish().map_err(|e| format!("GZip finish error: {e}"))
}

pub fn encode_zlib_nbt(root_name: &str, tag: &NbtTag) -> Result<Vec<u8>, String> {
    let raw = encode_nbt_root(root_name, tag);
    let mut enc = ZlibEncoder::new(Vec::new(), Compression::fast());
    enc.write_all(&raw)
        .map_err(|e| format!("Zlib encode error: {e}"))?;
    enc.finish().map_err(|e| format!("Zlib finish error: {e}"))
}
