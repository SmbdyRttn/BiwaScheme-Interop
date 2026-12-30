; scheme/browser/loop.scm
; 
; Looping Macro Definitions
;
(define-macro (while condition . body)
  (let* ([loop (gensym)])
    `(let ,loop () 
      (when ,condition 
        ,@body 
        (,loop)))))


(define-macro (until condition . body)
  (let* ([loop (gensym)])
    `(let ,loop () 
      (unless ,condition 
        ,@body  
        (,loop)))))


(define-macro (repeat . body)
  (let* ([loop (gensym)])
    `(let ,loop ()
      ,@body
      (,loop))))



(define-macro (sigma spec . body)
  (let* ([binding   (car spec)]
         [variable  (car binding)]
         [value     (cadr binding)]
         [limit     (cadr spec)]
         [increment (caddr spec)]
         [loop      (gensym)])
    `(let ,loop ([,variable ,value])
        (unless ,limit 
          ,@body
          (,loop ,increment)))))


(define-macro (for spec . body)
  (let* ([binding   (car spec)]
         [variable  (car binding)]
         [value     (cadr binding)]
         [condition (cadr spec)]
         [increment (caddr spec)]
         [loop      (gensym)])
    `(let ,loop ([,variable ,value])
        (when ,condition 
          ,@body
          (,loop ,increment)))))