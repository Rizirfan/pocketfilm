use std::collections::{HashMap, VecDeque};

/// Bounded LRU memory cache keyed by String, constrained by both maximum entry count and total byte weight.
pub struct BoundedLruCache<V> {
    max_entries: usize,
    max_bytes: usize,
    current_bytes: usize,
    map: HashMap<String, (V, usize)>,
    order: VecDeque<String>,
}

impl<V> BoundedLruCache<V> {
    pub fn new(max_entries: usize, max_bytes: usize) -> Self {
        Self {
            max_entries: max_entries.max(1),
            max_bytes: max_bytes.max(1024),
            current_bytes: 0,
            map: HashMap::new(),
            order: VecDeque::new(),
        }
    }

    pub fn get(&mut self, key: &str) -> Option<&V> {
        if self.map.contains_key(key) {
            self.touch(key);
            self.map.get(key).map(|(v, _)| v)
        } else {
            None
        }
    }

    pub fn insert(&mut self, key: String, value: V, weight_bytes: usize) {
        if let Some((_, old_weight)) = self.map.remove(&key) {
            self.current_bytes = self.current_bytes.saturating_sub(old_weight);
            self.order.retain(|k| k != &key);
        }

        while (self.map.len() >= self.max_entries || self.current_bytes + weight_bytes > self.max_bytes)
            && !self.order.is_empty()
        {
            if let Some(evict_key) = self.order.pop_front() {
                if let Some((_, w)) = self.map.remove(&evict_key) {
                    self.current_bytes = self.current_bytes.saturating_sub(w);
                }
            }
        }

        self.current_bytes += weight_bytes;
        self.map.insert(key.clone(), (value, weight_bytes));
        self.order.push_back(key);
    }

    pub fn len(&self) -> usize {
        self.map.len()
    }

    pub fn current_bytes(&self) -> usize {
        self.current_bytes
    }

    pub fn clear(&mut self) {
        self.map.clear();
        self.order.clear();
        self.current_bytes = 0;
    }

    fn touch(&mut self, key: &str) {
        self.order.retain(|k| k != key);
        self.order.push_back(key.to_string());
    }
}
