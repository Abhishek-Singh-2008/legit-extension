// Realistic LeetCode solutions used to verify approach classification.

export const PY_TWO_SUM_HASH = `class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        seen = {}
        for i, x in enumerate(nums):
            if target - x in seen:
                return [seen[target - x], i]
            seen[x] = i
        return []
`;

export const PY_TWO_SUM_HASH_COMMENTED = `class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        """One pass hash map: remember each value's index."""
        # value -> index
        seen = {}
        for i, x in enumerate(nums):
            # complement already seen?
            if target - x in seen:
                return [seen[target - x], i]  # found the pair
            seen[x] = i
        return []
`;

export const PY_TWO_SUM_HASH_RENAMED = `class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        index_of = {}
        for idx, val in enumerate(nums):
            if target - val in index_of:
                return [index_of[target - val], idx]
            index_of[val] = idx
        return []
`;

export const PY_TWO_SUM_HASH_REFORMATTED = `class Solution:
  def twoSum(self, nums: List[int], target: int) -> List[int]:
    seen = {}

    for i, x in enumerate(nums):
      if target - x in seen: return [seen[target - x], i]
      seen[x] = i

    return []
`;

export const PY_TWO_SUM_HASH_MINOR = `class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        seen = {}
        for i, x in enumerate(nums):
            need = target - x
            if need in seen:
                return [seen[need], i]
            seen[x] = i
        return []
`;

export const PY_TWO_SUM_BRUTE = `class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        n = len(nums)
        for i in range(n):
            for j in range(i + 1, n):
                if nums[i] + nums[j] == target:
                    return [i, j]
        return []
`;

export const PY_TWO_SUM_SORT_TWO_POINTERS = `class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        pairs = sorted((x, i) for i, x in enumerate(nums))
        lo, hi = 0, len(pairs) - 1
        while lo < hi:
            s = pairs[lo][0] + pairs[hi][0]
            if s == target:
                return sorted([pairs[lo][1], pairs[hi][1]])
            if s < target:
                lo += 1
            else:
                hi -= 1
        return []
`;

export const PY_FIB_RECURSION = `class Solution:
    def fib(self, n: int) -> int:
        if n < 2:
            return n
        return self.fib(n - 1) + self.fib(n - 2)
`;

export const PY_FIB_DP = `class Solution:
    def fib(self, n: int) -> int:
        if n < 2:
            return n
        dp = [0] * (n + 1)
        dp[1] = 1
        for i in range(2, n + 1):
            dp[i] = dp[i - 1] + dp[i - 2]
        return dp[n]
`;

export const PY_ISLANDS_BFS = `class Solution:
    def numIslands(self, grid: List[List[str]]) -> int:
        rows, cols = len(grid), len(grid[0])
        count = 0
        for r in range(rows):
            for c in range(cols):
                if grid[r][c] == "1":
                    count += 1
                    q = deque([(r, c)])
                    grid[r][c] = "0"
                    while q:
                        x, y = q.popleft()
                        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                            nx, ny = x + dx, y + dy
                            if 0 <= nx < rows and 0 <= ny < cols and grid[nx][ny] == "1":
                                grid[nx][ny] = "0"
                                q.append((nx, ny))
        return count
`;

export const PY_ISLANDS_DFS = `class Solution:
    def numIslands(self, grid: List[List[str]]) -> int:
        rows, cols = len(grid), len(grid[0])

        def dfs(r, c):
            if r < 0 or c < 0 or r >= rows or c >= cols or grid[r][c] != "1":
                return
            grid[r][c] = "0"
            dfs(r + 1, c)
            dfs(r - 1, c)
            dfs(r, c + 1)
            dfs(r, c - 1)

        count = 0
        for r in range(rows):
            for c in range(cols):
                if grid[r][c] == "1":
                    dfs(r, c)
                    count += 1
        return count
`;

/** Python: moving a line out of the loop changes logic only via indentation. */
export const PY_INDENT_A = `def f(nums):
    total = 0
    for x in nums:
        total += x
        print(total)
    return total
`;
export const PY_INDENT_B = `def f(nums):
    total = 0
    for x in nums:
        total += x
    print(total)
    return total
`;

export const JAVA_TWO_SUM_HASH = `class Solution {
    public int[] twoSum(int[] nums, int target) {
        Map<Integer, Integer> seen = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            int need = target - nums[i];
            if (seen.containsKey(need)) {
                return new int[] { seen.get(need), i };
            }
            seen.put(nums[i], i);
        }
        return new int[0];
    }
}
`;

export const JAVA_TWO_SUM_HASH_COMMENTED = `class Solution {
    /**
     * Single pass with a HashMap.
     * Time O(n), space O(n).
     */
    public int[] twoSum(int[] nums, int target) {
        Map<Integer, Integer> seen = new HashMap<>(); // value -> index
        for (int i = 0; i < nums.length; i++) {
            int need = target - nums[i];
            /* look for the complement */
            if (seen.containsKey(need)) {
                return new int[] { seen.get(need), i };
            }
            seen.put(nums[i], i);
        }
        return new int[0]; // "// not a comment" inside nothing
    }
}
`;

export const JAVA_TWO_SUM_HASH_REORDERED = `class Solution {
    public int[] twoSum(int[] nums, int target) {
        Map<Integer, Integer> seen = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            int cur = nums[i];
            int need = target - cur;
            if (seen.containsKey(need)) {
                return new int[] { seen.get(need), i };
            }
            seen.put(cur, i);
        }
        return new int[0];
    }
}
`;

export const JAVA_TWO_SUM_BRUTE = `class Solution {
    public int[] twoSum(int[] nums, int target) {
        for (int i = 0; i < nums.length; i++) {
            for (int j = i + 1; j < nums.length; j++) {
                if (nums[i] + nums[j] == target) {
                    return new int[] { i, j };
                }
            }
        }
        return new int[0];
    }
}
`;

/** A comment marker inside a string is code, not a comment. */
export const JAVA_STRING_A = `class S { String f() { return "a//b"; } }`;
export const JAVA_STRING_B = `class S { String f() { return "a"; } }`;

export const CPP_REVERSE_LIST_ITER = `class Solution {
public:
    ListNode* reverseList(ListNode* head) {
        ListNode* prev = nullptr;
        while (head) {
            ListNode* nxt = head->next;
            head->next = prev;
            prev = head;
            head = nxt;
        }
        return prev;
    }
};
`;

export const CPP_REVERSE_LIST_ITER_RENAMED_REFORMATTED = `class Solution {
public:
    ListNode* reverseList(ListNode* cur) {
        ListNode *res = nullptr;
        while (cur)
        {
            ListNode *tmp = cur->next;
            cur->next = res; res = cur; cur = tmp;
        }
        return res;
    }
};
`;

export const CPP_REVERSE_LIST_RECURSIVE = `class Solution {
public:
    ListNode* reverseList(ListNode* head) {
        if (!head || !head->next) return head;
        ListNode* rest = reverseList(head->next);
        head->next->next = head;
        head->next = nullptr;
        return rest;
    }
};
`;
